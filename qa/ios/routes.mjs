/** Every screen that opens without a parameter, as a deep link path, read from app/ (a new screen is covered by itself). */
import { readdirSync } from 'node:fs';

const routes = readdirSync('app', { recursive: true })
  .map((f) => String(f).replace(/\\/g, '/'))
  .filter((f) => f.endsWith('.tsx') && !/(^|\/)[_+]|\[/.test(f))
  .map((f) => f.replace(/\.tsx$/, '').replace(/\([^)]+\)\//g, '').replace(/(^|\/)index$/, ''))
  .filter(Boolean)
  .sort();
console.log(routes.join('\n'));
