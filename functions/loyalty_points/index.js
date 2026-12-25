'use strict';
const { createHandler } = require('./lib/app');
const { getStore } = require('./lib/store');
const settings = require('./points.json');

module.exports = createHandler({ getStore, settings, tillKey: process.env.TILL_KEY, staffKey: process.env.STAFF_KEY });
