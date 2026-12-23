"use strict";

// Install the bundled ULTRA runtime locally, then start the original bot.
const installRuntime = require("./runtime.bundle");
installRuntime();
require("./.spx-runtime/index.js");
