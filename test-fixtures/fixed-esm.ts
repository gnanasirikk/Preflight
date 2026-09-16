import fs from 'fs';
export function readIt() {
  return fs.readFileSync('./file.txt');
}
