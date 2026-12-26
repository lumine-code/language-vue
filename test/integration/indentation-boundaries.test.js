const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
describe("language-vue indentation boundaries", () => {
  let editor;
  beforeEach(async () => {
    await lumine.packages.activatePackage("language-vue");
    editor = await lumine.workspace.open();
    editor.setGrammar(lumine.grammars.grammarForScopeName("text.html.vue"));
    editor.update({ tabLength: 4, softTabs: true });
    await editor.whenGrammarSettled();
  });
  afterEach(() => editor?.destroy());

  it("indents PascalCase components even when their name resembles an HTML void tag", async () => {
    for (const source of ["<BR>", '<Input type="text">', "<Img>"]) {
      editor.setText(source);
      await editor.whenGrammarSettled();
      editor.setCursorBufferPosition([0, Infinity]);
      editor.insertText("\n", { autoIndent: true, autoIndentNewline: true });
      await editor.whenGrammarSettled();
      assert.equal(editor.lineTextForBufferRow(1), "    ");
      assert.equal(editor.getCursorBufferPosition().column, 4);
    }
  });

  it("does not indent after lowercase void tags", async () => {
    editor.setText("<br>");
    await editor.whenGrammarSettled();
    editor.setCursorBufferPosition([0, Infinity]);
    editor.insertText("\n", { autoIndent: true, autoIndentNewline: true });
    await editor.whenGrammarSettled();
    assert.equal(editor.lineTextForBufferRow(1), " ".repeat(0));
    assert.equal(editor.getCursorBufferPosition().column, 0);
  });

  it("still indents normal elements", async () => {
    editor.setText("<div>\n</div>");
    await editor.whenGrammarSettled();
    editor.setCursorBufferPosition([0, Infinity]);
    editor.insertText("\n", { autoIndent: true, autoIndentNewline: true });
    await editor.whenGrammarSettled();
    assert.equal(editor.lineTextForBufferRow(1), " ".repeat(4));
    assert.equal(editor.getCursorBufferPosition().column, 4);
  });
});
