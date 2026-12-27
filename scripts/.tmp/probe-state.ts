import { createHeadlessEditor } from "@lexical/headless";
import { $convertFromMarkdownString } from "@lexical/markdown";
import { $getRoot, $getState, $setState, createState } from "lexical";
import { CONTENT_NODES, IMPORT_TRANSFORMERS } from "../../src/lib/lexical/config";

const alignLast = createState("alignLast", {
  parse: (v: unknown) => (typeof v === "string" ? v : ""),
});

const editor = createHeadlessEditor({ nodes: CONTENT_NODES, onError: () => {} });

editor.update(() => {
  $convertFromMarkdownString("四个字", IMPORT_TRANSFORMERS);
  const p = $getRoot().getChildren()[0]!;
  $setState(p, alignLast, "justify");
}, { discrete: true });

const json = editor.getEditorState().toJSON();
console.log("段落 JSON:", JSON.stringify(json.root.children[0]));

const back = editor.parseEditorState(JSON.stringify(json));
back.read(() => {
  const p = $getRoot().getChildren()[0]!;
  console.log("读回来:", JSON.stringify($getState(p, alignLast)));
});
