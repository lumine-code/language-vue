const { describe, beforeEach, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const fs = require("fs");
const { STYLE_LANGUAGES } = require("../../lib/languages");

// The half of the grammar `tree-sitter-grammar-spec.js` cannot reach.
//
// `runGrammarTests` reads its assertions out of the fixture's own comments, and
// a comment is only recognised where the grammar scopes one — so nothing inside
// a `<script>` or `<style>` body, which is `raw_text`, can be asserted there.
// Those blocks are the whole point of an SFC, so they are asserted here instead,
// by position.

const FIXTURE = path.join(__dirname, "../../spec/fixtures", "sample.vue");
const packagePath = (name) => {
  const sibling = path.resolve(__dirname, "../../..", name);
  return fs.existsSync(sibling) ? sibling : name;
};

// The first column of the first line whose text contains `needle`.
function positionOf(editor, needle, offset = 0) {
  const lines = editor.getBuffer().getLines();
  for (let row = 0; row < lines.length; row++) {
    const column = lines[row].indexOf(needle);
    if (column !== -1) return { row, column: column + offset };
  }
  throw new Error(`Fixture has no line containing ${JSON.stringify(needle)}`);
}

function scopesAt(editor, position) {
  return editor.scopeDescriptorForBufferPosition(position).getScopesArray();
}

describe("Vue injections", () => {
  let editor;

  beforeEach(async () => {
    await lumine.packages.activatePackage("language-vue");
    // Every grammar the fixture's `lang` attributes and expressions resolve to.
    await lumine.packages.activatePackage(packagePath("language-javascript"));
    await lumine.packages.activatePackage(packagePath("language-typescript"));
    await lumine.packages.activatePackage(packagePath("language-css"));
    await lumine.packages.activatePackage(packagePath("language-less"));
    await lumine.packages.activatePackage(packagePath("language-sass"));

    editor = await lumine.workspace.open(FIXTURE);
    await editor.languageMode.ready;
  });

  it("parses the fixture without error", async () => {
    assert.equal(editor.languageMode.tree.rootNode.hasError, false);
  });

  it('injects TypeScript into `<script lang="ts">`', () => {
    // `export` on the first line of the block body.
    const position = positionOf(editor, "export default", 2);
    assert.ok(scopesAt(editor, position).includes("source.ts"));
  });

  it('injects SCSS into `<style lang="scss">`', () => {
    const position = positionOf(editor, "  color: red;", 4);
    assert.ok(scopesAt(editor, position).includes("source.css.scss"));
  });

  it("injects TypeScript into an interpolation", () => {
    const position = positionOf(editor, "{{ label }}", 4);
    assert.ok(scopesAt(editor, position).includes("source.ts"));
  });

  it("injects TypeScript into a directive value", () => {
    const position = positionOf(editor, ':title="x"', 8);
    assert.ok(scopesAt(editor, position).includes("source.ts"));
  });

  it("leaves a plain attribute value alone", () => {
    // The counterpart to the rule above: `class="a"` is a literal, not an
    // expression, and must not pick up a source scope.
    const position = positionOf(editor, 'class="a"', 7);
    assert.ok(!scopesAt(editor, position).includes("source.ts"));
  });

  it("injects quoted and unquoted directive values alongside dynamic script blocks", async () => {
    editor.setText(
      '<template><p v-if=enabled :title="value" class="plain">{{ count }}</p></template><script>const x = 1;</script>',
    );
    await editor.languageMode.atTransactionEnd();
    for (const needle of ["enabled", "value", "count"]) {
      assert.ok(scopesAt(editor, positionOf(editor, needle)).includes("source.ts"));
    }
    assert.ok(!scopesAt(editor, positionOf(editor, "plain")).includes("source.ts"));
    assert.ok(scopesAt(editor, positionOf(editor, "const")).includes("source.js"));
    assert.equal(
      editor.languageMode
        .getAllInjectionLayers()
        .filter((layer) => layer.grammar.scopeName === "source.ts").length,
      3,
    );
  });

  it("preserves block aliases, defaults and unknown-language refusal", async () => {
    editor.setText(
      [
        '<script lang=" MJS ">const first = 1;</script>',
        '<script lang="babel">const second = 2;</script>',
        "<script>const fallback = 3;</script>",
        '<script lang="unknown">const untouched = 4;</script>',
        '<style lang="POSTCSS">.card { color: red; }</style>',
        '<style lang="stylus">.untouched { color: red; }</style>',
        "<script></script><style></style>",
      ].join("\n"),
    );
    await editor.languageMode.atTransactionEnd();
    for (const needle of ["first", "second", "fallback"]) {
      assert.ok(scopesAt(editor, positionOf(editor, needle)).includes("source.js"));
    }
    assert.ok(!scopesAt(editor, positionOf(editor, "const untouched")).includes("source.js"));
    assert.ok(scopesAt(editor, positionOf(editor, ".card")).includes("source.css"));
    assert.ok(!scopesAt(editor, positionOf(editor, ".untouched")).includes("source.css"));
  });

  it("annotates plain attribute values and comments without treating directives as URLs", async () => {
    await lumine.packages.activatePackage(packagePath("language-hyperlink"));
    await lumine.packages.activatePackage(packagePath("language-todo"));
    editor.setText(
      "<template><!-- TODO https://example.com/comment -->" +
        '<a href="https://example.com/quoted" data-url=https://example.com/bare ' +
        ":href=\"'https://example.com/expression'\">link</a></template>",
    );
    await editor.languageMode.atGrammarSettlement();
    const annotations = editor.languageMode
      .getAllInjectionLayers()
      .filter((layer) => layer.depth === 1 && layer.grammar.scopeName === "text.hyperlink");
    assert.equal(annotations.length, 3);
    const contents = annotations.flatMap((layer) =>
      layer.getCurrentRanges().map((range) => editor.getTextInBufferRange(range)),
    );
    assert.ok(contents.join("\n").includes("/quoted"));
    assert.ok(contents.join("\n").includes("/bare"));
    assert.ok(!contents.join("\n").includes("/expression"));
  });

  describe("language resolution", () => {
    // `language()` returns an exact injection alias. These assertions verify
    // that every runtime mapping reaches one registered grammar.
    const CASES = [
      ["javascript", "source.js"],
      ["typescript", "source.ts"],
      ["tsx", "source.tsx"],
      ["css", "source.css"],
      ["scss", "source.css.scss"],
      ["less", "source.css.less"],
      ["sass", "source.sass"],
    ];

    for (const [languageString, scopeName] of CASES) {
      it(`resolves ${languageString} to ${scopeName}`, () => {
        const grammar = lumine.grammars.treeSitterGrammarForLanguageString(languageString);
        assert.equal(grammar?.scopeName, scopeName);
      });
    }

    it("maps Less and indented Sass to their dedicated parser aliases", () => {
      assert.equal(STYLE_LANGUAGES.less, "less");
      assert.equal(STYLE_LANGUAGES.sass, "sass");
    });
  });
});
