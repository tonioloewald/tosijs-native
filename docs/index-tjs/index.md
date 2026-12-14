# Reference

The package has two entry points. `tosijs-native` is what an app imports: `createNative`
(the API), `defineConfig` and the lists a config draws on, the protocol's lists, and the
bridges, with `nativeBridge()` picking the one the page runs in. `tosijs-native/contract`
is the contract suite, which only a shell's author runs, so an app never carries it.

The pages in this section follow the code: the API and the config first, then the bridge
protocol and each bridge, then the suite.
