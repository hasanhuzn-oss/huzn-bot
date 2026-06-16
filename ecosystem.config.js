module.exports = {
  apps: [{
    name: "huZn-bot",
    script: "src/index.js",
    instances: 1,
    exec_mode: "fork",
    watch: false,
    env: {
      NODE_ENV: "production",
    },
    error_file: "./logs/pm2-error.log",
    out_file: "./logs/pm2-out.log",
    log_file: "./logs/pm2-combined.log",
    time: true,
    max_restarts: 10,
    restart_delay: 5000,
    min_uptime: 10000,
    exp_backoff_restart_delay: 100,
    kill_timeout: 10000,
    // Auto-restart on crash — 2x lebih stabil
    autorestart: true,
    // Jika memory melebihi 500MB, restart otomatis
    max_memory_restart: "500M",
  }]
};
