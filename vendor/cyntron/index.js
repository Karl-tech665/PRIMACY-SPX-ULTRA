"use strict";

const MAX_MESSAGES_PER_CHAT = 500;

const store = {
    messages: Object.create(null)
};

function saveMessage(message) {
    if (!message?.key?.id || !message?.key?.remoteJid) {
        return false;
    }

    const chatId = message.key.remoteJid;

    if (!store.messages[chatId]) {
        store.messages[chatId] = Object.create(null);
    }

    const chatMessages = store.messages[chatId];

    chatMessages[message.key.id] = message;

    const ids = Object.keys(chatMessages);

    while (ids.length > MAX_MESSAGES_PER_CHAT) {
        const oldestId = ids.shift();
        delete chatMessages[oldestId];
    }

    return true;
}

function clearMessages(chatId) {
    if (chatId) {
        delete store.messages[chatId];
        return true;
    }

    store.messages = Object.create(null);
    return true;
}

module.exports = {
    store,
    saveMessage,
    clearMessages
};
