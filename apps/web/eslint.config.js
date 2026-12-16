import reactHooks from "eslint-plugin-react-hooks";
import base from "../../eslint.base.js";

export default [
  ...base,
  {
    files: ["**/*.{ts,tsx}"],
    plugins: { "react-hooks": reactHooks },
    // react-hooks 7 recommended set, all React Compiler rules on (apps/mobile still turns four off, see its config).
    rules: reactHooks.configs.recommended.rules,
  },
];
