const { describe, beforeEach, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { Point } = require("lumine");

const HTML_HIGHLIGHTS_PATH = path.join(__dirname, "../..", "grammars", "vue-html-highlights.scm");
const VUE_HIGHLIGHTS_PATH = path.join(__dirname, "../..", "grammars", "vue-highlights.scm");
const packagePath = (name) => path.resolve(__dirname, "../../..", name);

// Asserts the scopes the grammar actually produces, using the fixture beside
// this file. `runGrammarTests` reads `<- scope` and `^ scope` assertions out of
// the fixture's own comments, so the fixture is the readable spec.
//
// A fixture whose assertions never run still reports green, so break one
// expected scope and confirm this fails before trusting it.
//
// Nothing inside `<script>` or `<style>` can be asserted here: their bodies are
// `raw_text`, so a `<!-- -->` written there is not scoped as a comment and the
// assertion is silently skipped. `injections-spec.js` covers those blocks.

describe("Vue Tree-sitter grammar", () => {
  beforeEach(async () => {
    await lumine.packages.activatePackage("language-vue");
    // The fixture asserts `source.ts` inside an interpolation and a directive
    // value. Without this the injection resolves to nothing, the assertion
    // fails, and the reason is not obvious from the message.
    await lumine.packages.activatePackage(packagePath("language-typescript"));
  });

  it("tokenizes the fixture", async () => {
    await runGrammarTests(path.join(__dirname, "../../spec/fixtures", "sample.vue"), /<!--/, /-->/);
  });

  it("preserves HTML tag classes and empty attribute delimiters", async () => {
    const editor = await lumine.workspace.open("tag-scopes.vue");
    const text = [
      "<template>",
      "<html><div><span><custom first=\"\" second='' /></span></div></html>",
      "</template>",
    ].join("\r\n");
    editor.setText(text);
    await editor.languageMode.ready;

    const scopesAt = (needle, offset = 0, occurrence = 0) => {
      let index = -1;
      for (let count = 0; count <= occurrence; count++) index = text.indexOf(needle, index + 1);
      return editor
        .scopeDescriptorForBufferPosition(
          editor.getBuffer().positionForCharacterIndex(index + offset),
        )
        .getScopesArray();
    };

    for (const occurrence of [0, 1]) {
      assert.ok(scopesAt("html", 0, occurrence).includes("entity.name.tag.structure.html.html"));
      assert.ok(scopesAt("div", 0, occurrence).includes("entity.name.tag.block.div.html"));
      assert.ok(scopesAt("span", 0, occurrence).includes("entity.name.tag.inline.span.html"));
    }
    assert.ok(scopesAt("custom").includes("entity.name.tag.html"));
    assert.ok(scopesAt("<custom").includes("punctuation.definition.tag.begin.html"));
    assert.ok(scopesAt("/>", 1).includes("punctuation.definition.tag.end.html"));

    for (const [quote, opening, closing] of [
      ['"', 0, 1],
      ["'", 0, 1],
    ]) {
      assert.ok(scopesAt(quote, 0, opening).includes("punctuation.definition.string.begin.html"));
      assert.ok(!scopesAt(quote, 0, opening).includes("punctuation.definition.string.end.html"));
      assert.ok(scopesAt(quote, 0, closing).includes("punctuation.definition.string.end.html"));
      assert.ok(!scopesAt(quote, 0, closing).includes("punctuation.definition.string.begin.html"));
    }
  });

  it("keeps a six-row tile local inside a 6000-attribute HTML tag", async () => {
    const editor = await lumine.workspace.open("large-start-tag.vue");
    const lines = [
      "<template>",
      "<root",
      ...Array.from({ length: 6000 }, (_, index) => `  key_${index}="value_${index}"`),
      ">body</root>",
      "</template>",
    ];
    editor.setText(lines.join("\r\n"));
    const languageMode = editor.getBuffer().languageMode;
    await languageMode.ready;
    assert.equal(editor.languageMode.tree.rootNode.hasError, false);

    const startRow = 2999;
    const endRow = startRow + 6;
    const layer = languageMode.rootLanguageLayer;
    const captures = layer.queries.highlightsQuery.captures(layer.tree.rootNode, {
      startPosition: new Point(startRow, 0),
      endPosition: new Point(endRow, 0),
    });

    assert.ok(captures.length <= 60);
    assert.equal(
      captures.every(
        ({ node }) => node.startPosition.row >= startRow && node.startPosition.row < endRow,
      ),
      true,
    );
  });

  it("keeps unbounded HTML tag contexts leaf-rooted", () => {
    const query = fs.readFileSync(HTML_HIGHLIGHTS_PATH, "utf8");
    assert.doesNotMatch(query, /^\((?:start_tag|end_tag|self_closing_tag)\b/m);
    assert.ok(query.includes('(#is? test.childOfType "start_tag end_tag")'));
    assert.ok(query.includes('(#is? test.childOfType "start_tag end_tag self_closing_tag")'));
  });

  it("keeps the top-level template tag scope local inside a 6000-child SFC", async () => {
    const query = fs.readFileSync(VUE_HIGHLIGHTS_PATH, "utf8");
    assert.doesNotMatch(query, /\(template_element\s+\((?:start_tag|end_tag)/);
    assert.ok(query.includes('(#is? test.typeAt "parent.parent template_element")'));

    const editor = await lumine.workspace.open("large-template.vue");
    const lines = [
      "<template>",
      ...Array.from({ length: 6000 }, (_, index) => `  <div>${index}</div>`),
      "</template>",
    ];
    editor.setText(lines.join("\r\n"));
    const languageMode = editor.getBuffer().languageMode;
    await languageMode.ready;
    assert.equal(editor.languageMode.tree.rootNode.hasError, false);
    assert.ok(
      editor
        .scopeDescriptorForBufferPosition([0, 1])
        .getScopesArray()
        .includes("entity.name.tag.structure.template.vue"),
    );
    assert.ok(
      editor
        .scopeDescriptorForBufferPosition([6001, 2])
        .getScopesArray()
        .includes("entity.name.tag.structure.template.vue"),
    );

    const startRow = 2998;
    const endRow = startRow + 6;
    const layer = languageMode.rootLanguageLayer;
    const captures = layer.queries.highlightsQuery.captures(layer.tree.rootNode, {
      startPosition: new Point(startRow, 0),
      endPosition: new Point(endRow, 0),
    });
    assert.ok(captures.length <= 72);
    assert.equal(
      captures.every(
        ({ node }) => node.startPosition.row >= startRow && node.startPosition.row < endRow,
      ),
      true,
    );
  });
});
