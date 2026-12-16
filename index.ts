/**
 * App entry (package.json "main"). Side effects that must run before any screen go here as BARE imports, above the
 * router entry: Metro `inlineRequires` defers named imports (A010 B-01, fact startup-order-and-time-edge-cases).
 */
import './src/i18n';
import 'expo-router/entry';
