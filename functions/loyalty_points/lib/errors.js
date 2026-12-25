'use strict';

// An error whose message and details are safe to show to the caller.
class AppError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

// What the Catalyst SDK rejects with: plain objects { statusCode, code, message }.
const isDuplicate = (err) => Boolean(err) && err.code === 'DUPLICATE_VALUE';
const isBusy = (err) => Boolean(err) && (err.statusCode === 429 || err.code === 'TOO_MANY_REQUESTS');

module.exports = { AppError, isDuplicate, isBusy };
