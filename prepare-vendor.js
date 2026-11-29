'use strict';

const fs = require('fs');
const path = require('path');
const cp = require('child_process');

const ROOT = __dirname;
const ARCHIVE = path.join(ROOT, 'vendor.tar.gz');
const VENDOR_DIR = path.join(ROOT, 'vendor');

function prepareVendor() {
    if (fs.existsSync(VENDOR_DIR) && fs.readdirSync(VENDOR_DIR).length > 0) {
        console.log('[VENDOR] Folder already exists. Skipping extraction.');
        return;
    }

    if (!fs.existsSync(ARCHIVE)) {
        console.error('[VENDOR] vendor.tar.gz not found!');
        process.exit(1);
    }

    console.log('[VENDOR] Extracting vendor.tar.gz...');

    try {
        cp.execFileSync('tar', ['-xzf', ARCHIVE, '-C', ROOT], {
            stdio: 'inherit'
        });

        if (!fs.existsSync(VENDOR_DIR)) {
            console.error('[VENDOR] Extraction failed: vendor folder missing.');
            process.exit(1);
        }

        console.log('[VENDOR] Extraction completed successfully.');
    } catch (err) {
        console.error('[VENDOR] Extraction error:', err.message);
        process.exit(1);
    }
}

prepareVendor();
