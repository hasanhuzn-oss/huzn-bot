const { createLogger, format, transports } = require("winston");
const path = require("path");
const config = require("../cfg/config.json");

const logger = createLogger({
  level: process.env.LOG_LEVEL || "info",
  format: format.combine(
    format.timestamp({ format: "YYYY-MM-DD HH:mm:ss" }),
    format.errors({ stack: true }),
    format.json()
  ),
  transports: [
    new transports.Console({
      format: format.combine(
        format.colorize(),
        format.printf(({ timestamp, level, message }) => {
          return `[${timestamp}] ${level}: ${message}`;
        })
      ),
    }),
    new transports.File({
      filename: path.join(config.logging.output_dir, "error.log"),
      level: "error",
      maxFiles: config.logging.max_files,
      maxsize: config.logging.max_size,
    }),
    new transports.File({
      filename: path.join(config.logging.output_dir, "runtime.log"),
      maxFiles: config.logging.max_files,
      maxsize: config.logging.max_size,
    }),
  ],
});

module.exports = logger;
