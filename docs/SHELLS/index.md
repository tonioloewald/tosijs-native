# Picking a bridge

`nativeBridge()` returns the bridge of whichever shell the page is running in (Swift, then
Tauri) and the web fallback everywhere else, so a game writes one line for every target:

```typescript
const native = await createNative(config, nativeBridge())
```

The options are the web fallback's, and apply only when no shell is found.
