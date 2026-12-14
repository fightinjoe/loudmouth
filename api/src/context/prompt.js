/**
 * Runtime prompt source for /context.
 */

const fs = require('node:fs');
const path = require('node:path');

const TEMPLATE = fs.readFileSync(path.join(__dirname, 'prompt.txt'), 'utf8');

/**
 * @param {{ seed: string, language: 'zh'|'ja'|'es'|'es-ES'|'es-419'|'cs'|'uk'|'fr', ability?: 'none'|'basics'|'conversational' }} params
 * @returns {{ instructions: string, input: string }}
 */
function buildContextPrompt({ seed, language, ability }) {
  return {
    instructions: TEMPLATE,
    input: JSON.stringify({ seed, language, ability }),
  };
}

module.exports = { buildContextPrompt };
