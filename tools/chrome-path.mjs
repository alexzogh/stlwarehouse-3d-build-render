import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export function chromePath() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const candidates = process.platform === 'darwin'
    ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
    : [join(homedir(), '.cache', 'puppeteer', 'chrome', 'win64-158.0.8127.91', 'chrome-win64', 'chrome.exe'),
      'C:/Program Files/Google/Chrome/Application/chrome.exe',
      'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'];
  const executable = candidates.find(path => existsSync(path));
  if (executable) return executable;
  throw Error('Set CHROME_PATH to the Chrome or Edge executable');
}
