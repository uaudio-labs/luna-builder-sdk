# Type Alias: SecretStorage

```ts
type SecretStorage = "keychain" | "memory" | "none";
```

Where [Secrets](../classes/Secrets.md) keeps values: the OS credential store, page memory, or nowhere
(`'none'`, on a page LUNA opened on another device, where every call rejects).
