// The whole package on one global, for a host that cannot load an ES module: a bare
// JavaScript engine (JavaScriptCore on a platform with no web view). Built as a classic
// script by src/headless.test.ts.
import * as lib from './index.tjs'
;(globalThis as any).tosijsNative = lib
