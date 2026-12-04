// Evaluated before diag.js (import order), so the offline build has Three.js
// available without a server.
import * as THREE from 'three';
globalThis.__DIAG_THREE__ = THREE;
