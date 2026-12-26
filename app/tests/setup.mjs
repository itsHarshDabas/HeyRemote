// Lets Node run the app's own files: they import each other without ".ts", like Metro and tsc want it.
import { registerHooks } from 'node:module';

registerHooks({
  resolve(name, context, next) {
    if (name === 'expo-crypto') return { url: new URL('./expo-crypto.ts', import.meta.url).href, shortCircuit: true };
    if (/^\.\.?\//.test(name) && !/\.\w+$/.test(name)) return next(`${name}.ts`, context);
    return next(name, context);
  },
});
