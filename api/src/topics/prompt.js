/**
 * Runtime prompt source for /topics.
 */

const fs = require('node:fs');
const path = require('node:path');

const TEMPLATE = fs.readFileSync(path.join(__dirname, 'prompt.txt'), 'utf8');
const INSTRUCTIONS = TEMPLATE.replace('{{LEARNER_RULE}}', '').replace(/\n{3,}/g, '\n\n');

/**
 * @param {{ seed: string, language: string, ability: string, answers: Record<string, string>, draftTopics: { label: string, checked: boolean }[] }} params
 * @returns {{ instructions: string, input: string }}
 */
function buildTopicsPrompt({ seed, language, ability, answers, draftTopics }) {
  return {
    instructions: INSTRUCTIONS,
    input: JSON.stringify({ seed, language, ability, answers, draftTopics }),
  };
}

module.exports = { buildTopicsPrompt };
