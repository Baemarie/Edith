/**
 * Unit tests for WhatsApp Quiz Bot modules
 */

const MessagePreprocessor = require('../modules/MessagePreprocessor');
const ResponseFormatter = require('../modules/ResponseFormatter');

let passed = 0;
let failed = 0;

function assert(condition, label) {
    if (condition) {
        console.log(`  ✅ ${label}`);
        passed++;
    } else {
        console.error(`  ❌ ${label}`);
        failed++;
    }
}

// ─── MessagePreprocessor tests ────────────────────────────────────────────────
console.log('\n📋 MessagePreprocessor Tests\n');
const mp = new MessagePreprocessor();

// isQuestion
assert(!mp.isQuestion(''), 'Empty string is not a question');
assert(!mp.isQuestion('Hi'), 'Short string is not a question');
assert(mp.isQuestion('🔲 *One Piece ¹²*\nQuel est le vrai nom de Luffy?'), 'Quiz header detected');
assert(mp.isQuestion('*🎯 質問 22*\nQui est le capitaine?'), 'Japanese quiz header detected');
assert(mp.isQuestion('1. Qui est Naruto?'), 'Numbered question 1.');
assert(mp.isQuestion('1- Quel anime?'), 'Numbered question 1-');
assert(mp.isQuestion('Q1. Qui est le protagoniste?'), 'Q1. format');
assert(mp.isQuestion('Question 1 Quel est le nom?'), 'Question N format');
assert(mp.isQuestion('*1.* Qui est Zoro?'), 'Bold numbered question');
assert(mp.isQuestion('№1 Quel personnage?'), '№1 format');
assert(mp.isQuestion('《1》 Quel anime?'), '《1》 format');
assert(mp.isQuestion('質問 1 Qui est-ce?'), 'Japanese 質問 format');

// detectQuestionType
assert(mp.detectQuestionType('🔲 *One Piece ¹²*\nquestion') === 'anime_manga', 'Quiz header → anime_manga');
assert(mp.detectQuestionType('1. Question générale?') === 'general_knowledge', 'Numbered → general_knowledge');

// process
const result1 = mp.process('🔲 *One Piece ¹²*\n*Quel est le vrai nom de Luffy?*');
assert(result1.questionType === 'anime_manga', 'Quiz header type is anime_manga');
assert(result1.question.includes('[One Piece]'), 'Anime name extracted from header');
assert(!result1.question.includes('*'), 'Bold markers removed from question');

const result2 = mp.process('*1. Qui est le roi des pirates?*');
assert(result2.question === '1. Qui est le roi des pirates?', 'Strips outer * from simple question');

const result3 = mp.process('Q1- Quel est l\'équipage de Luffy?');
assert(result3.questionType === 'general_knowledge', 'Q1 format → general_knowledge');

// ─── ResponseFormatter tests ──────────────────────────────────────────────────
console.log('\n📋 ResponseFormatter Tests\n');
const rf = new ResponseFormatter();

assert(rf.format('Nx', 'anime_manga') === 'Nx', 'Nx response returns Nx');
assert(rf.format(null, 'anime_manga') === 'Nx', 'null response returns Nx');
assert(rf.format('', 'anime_manga') === 'Nx', 'empty string returns Nx');
assert(rf.format('Monkey D. Luffy', 'anime_manga') === 'Monkey D. Luffy', 'Normal response unchanged');
assert(rf.format('Monkey D. Luffy.', 'anime_manga') === 'Monkey D. Luffy', 'Trailing period removed');
assert(rf.format('  Sasuke  ', 'anime_manga') === 'Sasuke', 'Whitespace trimmed');

const longStr = 'A'.repeat(5000);
assert(rf.format(longStr, 'general_knowledge').length === 4000, 'Long response truncated to 4000 chars');

// ─── Summary ──────────────────────────────────────────────────────────────────
console.log(`\n${'─'.repeat(50)}`);
console.log(`Results: ${passed} passed, ${failed} failed`);
if (failed === 0) {
    console.log('🎉 All tests passed!');
} else {
    console.log('⚠️  Some tests failed. Check output above.');
    process.exit(1);
}
