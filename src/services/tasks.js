const fs = require("fs");
const path = require("path");
const config = require("../../cfg/config.json");

const TASK_FILE = path.resolve(config.tasks.storage_path);

function loadTasks() {
  if (!fs.existsSync(TASK_FILE)) return [];
  try {
    return JSON.parse(fs.readFileSync(TASK_FILE, "utf8"));
  } catch { return []; }
}

function saveTasks(tasks) {
  fs.mkdirSync(path.dirname(TASK_FILE), { recursive: true });
  fs.writeFileSync(TASK_FILE, JSON.stringify(tasks, null, 2), "utf8");
}

function addTask(text) {
  const tasks = loadTasks();
  const task = {
    id: Date.now(),
    text: text,
    done: false,
    created: new Date().toISOString()
  };
  tasks.push(task);
  saveTasks(tasks);
  return task;
}

function listTasks() {
  return loadTasks();
}

function completeTask(id) {
  const tasks = loadTasks();
  const task = tasks.find(t => t.id === parseInt(id));
  if (!task) return null;
  task.done = true;
  task.completed_at = new Date().toISOString();
  saveTasks(tasks);
  return task;
}

function deleteTask(id) {
  const tasks = loadTasks();
  const index = tasks.findIndex(t => t.id === parseInt(id));
  if (index === -1) return null;
  const removed = tasks.splice(index, 1)[0];
  saveTasks(tasks);
  return removed;
}

function clearDoneTasks() {
  const tasks = loadTasks().filter(t => !t.done);
  saveTasks(tasks);
  return tasks;
}

module.exports = { addTask, listTasks, completeTask, deleteTask, clearDoneTasks };