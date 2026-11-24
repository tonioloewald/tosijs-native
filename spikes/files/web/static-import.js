// A static module import of a CDN URL: only an import map (or a native redirect) can remap it.
import { value, dep } from 'https://cdn.example.net/assets/mod.js'
window.__static = { value, dep }
