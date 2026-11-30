import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';

const languages = ['en', 'de', 'fr', 'es', 'it'];
const read = (language, namespace) => JSON.parse(readFileSync(`src/locales/${language}/${namespace}.json`, 'utf8'));
const placeholders = text => [...text.matchAll(/{{\s*([^}]+?)\s*}}/g)].map(match => match[1]).sort();
function flatten(object, prefix = '', result = {}) {
  for (const [key, value] of Object.entries(object)) {
    const full = prefix ? `${prefix}.${key}` : key;
    if (typeof value === 'string') result[full] = value;
    else flatten(value, full, result);
  }
  return result;
}

for (const namespace of ['translation', 'interface']) {
  const english = flatten(read('en', namespace));
  for (const language of languages.slice(1)) test(`${language} ${namespace}: complete keys and preserved interpolation`, () => {
    const translated = flatten(read(language, namespace));
    assert.deepEqual(Object.keys(translated).sort(), Object.keys(english).sort());
    for (const [key, value] of Object.entries(english)) {
      assert.ok(translated[key]?.trim(), `Empty translation: ${key}`);
      assert.deepEqual(placeholders(translated[key]), placeholders(value), `Interpolation differs: ${key}`);
    }
  });
}

function sourceFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? sourceFiles(`${directory}/${entry.name}`) : [`${directory}/${entry.name}`]);
}

test('every literal interface translation has an English catalog entry', () => {
  const english = read('en','interface');
  const missing = [];
  for (const file of sourceFiles('src').filter(file => /\.tsx?$/.test(file))) {
    const source = ts.createSourceFile(file, readFileSync(file,'utf8'), ts.ScriptTarget.Latest, true);
    function visit(node) {
      if (ts.isCallExpression(node) && node.expression.getText(source) === 'translate'
        && node.arguments[0] && (ts.isStringLiteral(node.arguments[0]) || ts.isNoSubstitutionTemplateLiteral(node.arguments[0]))) {
        const text = node.arguments[0].text.trim();
        if (/[a-zA-Z]{2}/.test(text) && !Object.hasOwn(english,text)) missing.push(`${file}: ${text}`);
      }
      ts.forEachChild(node,visit);
    }
    visit(source);
  }
  assert.deepEqual(missing, []);
});
