// Запуск: node tests/run-tests.js
"use strict";
const { runTests } = require("../calc.js");
const results = runTests();
let bad = 0;
for (const r of results) {
  if (!r.ok) bad++;
  console.log(`${r.ok ? "✓" : "✗"} ${r.name}${r.ok ? "" : ` — очікувалось ${JSON.stringify(r.expected)}, вийшло ${JSON.stringify(r.actual)}`}`);
}
console.log(bad ? `\n✗ Помилок: ${bad} з ${results.length}` : `\n✓ Усі ${results.length} перевірок пройдено`);
process.exit(bad ? 1 : 0);
