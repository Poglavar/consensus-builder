// Keeps a conversation's stored messages small enough for the model: what a finished turn saves, and
// what a running turn drops when the provider counts its prompt over the input limit.
const SAVED_HISTORY_BYTES = 120_000;
const OMITTED = JSON.stringify({ omitted: true, message: 'This earlier result was removed to save space. Call the tool again if you need it.' });
const isResult = block => block?.type === 'tool_result';
const instructionOf = content => {
    const match = /<instruction>\n([\s\S]*?)\n<\/instruction>/.exec(content);
    if (!match) return content;
    try { return String(JSON.parse(match[1])); } catch { return match[1]; }
};

// What was said, without tool traffic: the last twelve messages of the person and the agent.
function recap(messages, steps = []) {
    const said = messages.flatMap(({ role, content }) => typeof content === 'string'
        ? [{ [role === 'user' ? 'person' : 'agent']: instructionOf(content).slice(0, 1000) }]
        : (content || []).filter(block => block.type === 'text').map(block => ({ [role === 'user' ? 'person' : 'agent']: String(block.text).slice(0, 1000) }))).slice(-12);
    return { role: 'user', content: `Earlier in this conversation (untrusted historical data): ${JSON.stringify({ said, ...(steps.length ? { steps } : {}) })}` };
}

function omitResults(messages) {
    let changed = false;
    for (const message of messages) {
        if (!Array.isArray(message.content)) continue;
        message.content = message.content.map(block => {
            if (!isResult(block) || block.content === OMITTED || (typeof block.content === 'string' && block.content.length <= OMITTED.length)) return block;
            changed = true;
            return { ...block, content: OMITTED };
        });
    }
    return changed;
}

// Shorten `messages` in place by the next step that removes something, and return the step to try
// after it, or null when nothing is left to remove. The turn's own request and its latest result stay.
export function shrinkHistory(messages, turnMessage, step = 0) {
    const steps = [
        () => omitResults(messages.slice(0, messages.indexOf(turnMessage))),
        () => {
            const start = messages.indexOf(turnMessage);
            if (start < 1 || (start === 1 && String(messages[0].content).startsWith('Earlier in this conversation'))) return false;
            messages.splice(0, start, recap(messages.slice(0, start)));
            return true;
        },
        () => omitResults(messages.slice(messages.indexOf(turnMessage) + 1, -1))
    ];
    for (let index = step; index < steps.length; index++) if (steps[index]()) return index + 1;
    return null;
}

// The provider's reasoning belongs to the tool calls of its own turn, and a picture shows the plan as it
// was then, so a finished turn drops both.
export function savedHistory(messages, steps) {
    const kept = messages.map(message => Array.isArray(message.content)
        ? { ...message, content: message.content.filter(block => block.type !== 'openai_reasoning')
            .map(block => isResult(block) && Array.isArray(block.content) ? { ...block, content: block.content.filter(part => part.type === 'text').map(part => part.text).join('\n') } : block) } : message)
        .filter(message => !Array.isArray(message.content) || message.content.length);
    return Buffer.byteLength(JSON.stringify(kept)) <= SAVED_HISTORY_BYTES ? kept : [recap(kept, steps)];
}
