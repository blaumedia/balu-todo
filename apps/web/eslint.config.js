import reactHooks from "eslint-plugin-react-hooks";
import base from "../../eslint.base.js";

export default [
  ...base,
  {
    files: ["**/*.{ts,tsx}"],
    plugins: { "react-hooks": reactHooks },
    // Same major (7.x) and rule set eslint-config-expo uses for mobile.
    rules: {
      ...reactHooks.configs.recommended.rules,
      // react-hooks 7 adds React Compiler rules that flag existing code (render-body ref
      // writes, setState in effects, a running counter in a render loop, impure calls).
      // Rewriting those components is its own change, so these four stay off, as in
      // apps/mobile/eslint.config.js. rules-of-hooks, exhaustive-deps and the other
      // compiler rules stay on.
      "react-hooks/refs": "off",
      "react-hooks/immutability": "off",
      "react-hooks/set-state-in-effect": "off",
      "react-hooks/purity": "off",
    },
  },
];
