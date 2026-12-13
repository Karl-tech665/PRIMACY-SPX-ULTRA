
'use strict';

const fs = require('fs');
const path = require('path');
const database = require('../../database');

const DATA_DIR = path.join(__dirname, '../../data');

const ANTIDELETE_PATH = path.join(DATA_DIR, 'antidelete.json');
const ANTIEDIT_PATH = path.join(DATA_DIR, 'antiedit.json');
const ANTITAGADMINS_PATH = path.join(DATA_DIR, 'antitagadmins.json');

const DB_FEATURES = [
    { key: 'antilink', label: '🔗 Anti-Link' },
    { key: 'antiSpam', label: '🛡️ Anti-Spam' },
    { key: 'antibadword', label: '🤬 Anti-Badword' },
    { key: 'antiimage', label: '🖼️ Anti-Image' },
    { key: 'antiaudio', label: '🔇 Anti-Audio' },
    { key: 'antisticker', label: '🎭 Anti-Sticker' },
    { key: 'antigif', label: '🎞️ Anti-GIF' },
    { key: 'antivideo', label: '🎬 Anti-Video' },
    { key: 'anticontact', label: '📇 Anti-Contact' },
    { key: 'antitag', label: '📛 Anti-Mass-Tag' },
    { key: 'antigroupmention', label: '📌 Anti-Group Mention' },
    { key: 'antibot', label: '🤖 Anti-Bot' },
    { key: 'antidemote', label: '⬇️ Anti-Demote' },
    { key: 'antipromote', label: '⬆️ Anti-Promote' },
    { key: 'antiviewonce', label: '👁️ Anti-View-Once Reveal' }
];

function loadJson(filePath) {
    try {
        fs.mkdirSync(path.dirname(filePath), {
            recursive: true
        });

        if (!fs.existsSync(filePath)) {
            fs.writeFileSync(filePath, '{}');
        }

        const parsed = JSON.parse(
            fs.readFileSync(filePath, 'utf8')
        );

        return parsed &&
            typeof parsed === 'object' &&
            !Array.isArray(parsed)
            ? parsed
            : {};
    } catch (error) {
        console.error(
            '[AntiAll] Read error:',
            error.message
        );

        return {};
    }
}

function saveJson(filePath, data) {
    try {
        fs.mkdirSync(path.dirname(filePath), {
            recursive: true
        });

        const temporary = `${filePath}.tmp`;

        fs.writeFileSync(
            temporary,
            JSON.stringify(data, null, 2)
        );

        fs.renameSync(temporary, filePath);

        return true;
    } catch (error) {
        console.error(
            '[AntiAll] Save error:',
            error.message
        );

        return false;
    }
}

function enabledIcon(value) {
    return value ? '✅' : '❌';
}

function getSnapshot(group) {
    const settings =
        database.getGroupSettings(group) || {};

    const forward =
        database.getAntiforwardSettings(group) || {};

    const tagAdmins =
        loadJson(ANTITAGADMINS_PATH)[group] || {};

    const deleteConfig =
        loadJson(ANTIDELETE_PATH);

    const editConfig =
        loadJson(ANTIEDIT_PATH);

    return {
        settings,
        forward,
        tagAdmins,

        antiDelete: Boolean(
            deleteConfig._global?.mode &&
            deleteConfig._global.mode !== 'off'
        ),

        antiEdit: Boolean(
            editConfig.mode &&
            editConfig.mode !== 'off'
        )
    };
}

module.exports = {
    name: 'antiall',
    aliases: ['allanti', 'antialll'],
    category: 'admin',
    description: 'Enable or disable the available group protection features',
    usage: '.antiall on | off | status',
    groupOnly: true,
    adminOnly: true,
    botAdminNeeded: false,

    async execute(sock, msg, args, extra) {
        const group = extra.from;
        const reply = extra.reply;

        const sub = String(
            args[0] || 'status'
        ).toLowerCase();

        if (!group || !group.endsWith('@g.us')) {
            return reply(
                '❌ This command can only be used in a group.'
            );
        }

        if (!['on', 'off', 'status'].includes(sub)) {
            return reply(
                'Usage: .antiall on | off | status'
            );
        }

        if (sub === 'status') {
            const state = getSnapshot(group);

            const lines = DB_FEATURES.map(feature =>
                `  ${enabledIcon(state.settings[feature.key] === true)} ${feature.label}`
            );

            lines.push(
                `  ${enabledIcon(state.forward.antiforward === true)} ↪️ Anti-Forward`,
                `  ${enabledIcon(state.tagAdmins.enabled === true)} 🛡️ Anti-Tag-Admins`,
                `  ${enabledIcon(state.antiDelete)} 🗑️ Anti-Delete (global)`,
                `  ${enabledIcon(state.antiEdit)} ✏️ Anti-Edit (global)`
            );

            return reply(
                `╭━━〔 ⚜️ 𝐏𝐑𝐈𝐌𝐀𝐂𝐘 𝐒𝐏𝐗 ⚜️ 〕━━⬣\n` +
                `┃ 🛡️ 𝐆𝐑𝐎𝐔𝐏 𝐏𝐑𝐎𝐓𝐄𝐂𝐓𝐈𝐎𝐍 𝐒𝐓𝐀𝐓𝐔𝐒\n` +
                `┃\n${lines.join('\n')}\n` +
                `╰━━━━━━━━━━━━━━━━⬣\n\n` +
                `Commands: .antiall on | off | status\n\n` +
                `> Powered by ⚜️PRIME⚜️`
            );
        }

        const turnOn = sub === 'on';
        const update = {};

        for (const feature of DB_FEATURES) {
            update[feature.key] = turnOn;
        }

        database.updateGroupSettings(
            group,
            update
        );

        // Anti-forward uses its dedicated database helpers.
        const forward =
            database.getAntiforwardSettings(group) || {};

        database.updateAntiforwardSettings(
            group,
            turnOn,
            forward.antiforwardAction || 'delete',
            forward.antiforwardMaxWarnings || 3
        );

        // Anti-tag-admins stores settings in its own per-group JSON file.
        const tagAdmins =
            loadJson(ANTITAGADMINS_PATH);

        tagAdmins[group] = {
            ...(tagAdmins[group] || {}),
            enabled: turnOn,
            action: tagAdmins[group]?.action || 'warn'
        };

        // Anti-delete and anti-edit are global features in their modules.
        const deleteConfig =
            loadJson(ANTIDELETE_PATH);

        if (turnOn) {
            deleteConfig._global = {
                mode: 'chat'
            };
        } else {
            delete deleteConfig._global;
        }

        const editConfig =
            loadJson(ANTIEDIT_PATH);

        editConfig.mode = turnOn
            ? 'chat'
            : 'off';

        const saved = [
            saveJson(ANTITAGADMINS_PATH, tagAdmins),
            saveJson(ANTIDELETE_PATH, deleteConfig),
            saveJson(ANTIEDIT_PATH, editConfig)
        ];

        if (saved.some(result => !result)) {
            return reply(
                '⚠️ Some protection settings were updated, but one or more JSON files could not be saved. Check the Render logs.'
            );
        }

        const label = turnOn
            ? 'ENABLED'
            : 'DISABLED';

        const icon = turnOn
            ? '✅'
            : '❌';

        return reply(
            `╭━━〔 ⚜️ 𝐏𝐑𝐈𝐌𝐀𝐂𝐘 𝐒𝐏𝐗 ⚜️ 〕━━⬣\n` +
            `┃ ${icon} 𝐀𝐋𝐋 𝐏𝐑𝐎𝐓𝐄𝐂𝐓𝐈𝐎𝐍𝐒 ${label}\n` +
            `┃\n` +
            DB_FEATURES.map(feature =>
                `┃ ${icon} ${feature.label}`
            ).join('\n') +
            `\n┃ ${icon} ↪️ Anti-Forward\n` +
            `┃ ${icon} 🛡️ Anti-Tag-Admins\n` +
            `┃ ${icon} 🗑️ Anti-Delete (global)\n` +
            `┃ ${icon} ✏️ Anti-Edit (global)\n` +
            `╰━━━━━━━━━━━━━━━━⬣\n\n` +
            `> Powered by ⚜️PRIME⚜️`
        );
    }
};
