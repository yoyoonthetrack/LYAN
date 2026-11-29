const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const messaging = fs.readFileSync(path.join(root, 'messaging-repository.js'), 'utf8');
const chat = fs.readFileSync(path.join(root, 'chat-logic.js'), 'utf8');

assert.match(messaging, /\.order\('created_at', \{ ascending: false \}\)/);
assert.equal(messaging.includes(".in('conversation_id', ids).limit(1)"), false);
assert.match(messaging, /hintIsId && !before && !after && \(!rows \|\| !rows\.length\)/);
assert.match(chat, /supabase\.channel\('lyann-messages', \{ config: \{ private: true \} \}\)/);
assert.match(chat, /messaging\.renderConversationList\(\)/);
const flush = chat.slice(chat.indexOf('function flushParkedLiveRows'), chat.indexOf('function settleOptimisticNode'));
assert.equal(flush.includes("row.sender_id !== getMyId()"), false);
