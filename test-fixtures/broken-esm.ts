const fs = require('fs');
export function readIt() {
  return fs.readFileSync('./file.txt');
}
