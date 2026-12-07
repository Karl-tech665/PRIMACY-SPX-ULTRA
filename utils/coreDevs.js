"use strict";

const digits = value => String(value || "").replace(/\D/g, "");

const CORE_DEVS = [
    { number: digits("254725977353"), name: "Prime" },
    { number: digits("254718711525"), name: "Karl" }
].filter(dev => dev.number);

module.exports = { CORE_DEVS };
