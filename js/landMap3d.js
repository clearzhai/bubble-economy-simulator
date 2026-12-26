(function (G) {
  'use strict';

  // Full-3D Greater Tokyo & Yokohama land map (v10 architecture):
  // - True vector base (water, green, roads, railways) via 2D Int16 quantized indexed geometry.
  // - 2.15M buildings: 200-archetype GPU InstancedMesh (2.41M matrices) + skyline + exact fallback.
  // - 60 individually colored & raycast-pickable 3D parcel building groups with dFdx/dFdy facet shading
  //   and clean Arknights-style floating callouts.
  // - Loads via classic lazy <script> bundles (lib/three-bundle.js + img/map3d/v10-*.js) so both
  //   direct file:// double-click launch and http:// dev/preview work seamlessly.
  var state = {
    initialized: false,
    loading: false,
    failedReason: null,
    hostEl: null,
    overlayEl: null,
    THREE: null,
    renderer: null,
    scene: null,
    camera: null,
    controls: null,
    manifest: null,
    parcelMeshes: {},
    parcelMeshList: [],
    pinEls: {},
    pinVisible: {},
    pinZ: {},
    pinXY: {},
    landById: {},
    selectedId: null,
    hoveredId: null,
    onSelect: null,
    rafId: 0,
    inRenderLoop: false,
    active: false,
    needsRender: false,
    interacting: false,
    idleFrames: 0,
    lastCamSig: '',
    lastHoverTs: 0,
    viewportW: 800,
    viewportH: 520,
    resizeObserver: null,
    pointerDownPos: null
  };

  var CENTER_LON = 139.6347974;
  var CENTER_LAT = 35.57542345;
  var M_PER_DEG_LAT = 111320;
  var M_PER_DEG_LON = 111320 * Math.cos(35.575 * Math.PI / 180);

  function lonLatToWorld(lon, lat) {
    return {
      x: (lon - CENTER_LON) * M_PER_DEG_LON,
      z: -(lat - CENTER_LAT) * M_PER_DEG_LAT
    };
  }

  var PRESET_COORDS = {
    full:       { lon: 139.655, lat: 35.585, dx: 0,    dy: 26000, dz: 24000 },
    marunouchi: { lon: 139.765, lat: 35.678, dx: -520, dy: 1150,  dz: 1550 },
    shinjuku:   { lon: 139.696, lat: 35.691, dx: -480, dy: 1050,  dz: 1450 },
    bay:        { lon: 139.768, lat: 35.642, dx: -800, dy: 2200,  dz: 2900 },
    west:       { lon: 139.648, lat: 35.632, dx: -700, dy: 2400,  dz: 3100 },
    yokohama:   { lon: 139.634, lat: 35.456, dx: -650, dy: 1450,  dz: 1950 }
  };

  var FAR_VISIBLE_IDS = {
    'L-001': 1, 'L-002': 1, 'L-009': 1, 'L-011': 1, 'L-019': 1,
    'L-028': 1, 'L-029': 1, 'L-040': 1, 'L-049': 1, 'L-055': 1, 'L-060': 1
  };

  // Directional 4-tone palettes (roof, wallL, wallM, wallR) for parcel states.
  // Roofs match the CSS legend/pin state colors; keep both sides in sync.
  var PARCEL_PALETTES = {
    default:  ['#e2a93b', '#c59333', '#ac802d', '#8a6724'],
    hover:    ['#f2bc4e', '#d3a444', '#b88f3b', '#947330'],
    selected: ['#ffdf6b', '#dec25d', '#c2a951', '#9c8841'],
    owned:    ['#2ebd85', '#28a474', '#239065', '#1c7351'],
    ownedHov: ['#3bd39a', '#33b886', '#2da075', '#24815e'],
    ownedSel: ['#55e6b0', '#4ac899', '#41af86', '#348c6b']
  };

  var loadedScripts = {};
  function loadScriptOnce(src) {
    if (loadedScripts[src]) return loadedScripts[src];
    loadedScripts[src] = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = function () { resolve(); };
      s.onerror = function () { reject(new Error('无法加载资源脚本：' + src)); };
      document.head.appendChild(s);
    });
    return loadedScripts[src];
  }

  async function decodeB64Gz(b64) {
    var bytes;
    if (typeof Uint8Array.fromBase64 === 'function') {
      bytes = Uint8Array.fromBase64(b64);
    } else {
      var bin = atob(b64);
      var len = bin.length;
      bytes = new Uint8Array(len);
      for (var i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
    }
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('当前浏览器不支持原生 DecompressionStream(gzip)，请使用 Chrome/Edge 80+ 打开。');
    }
    var ds = new DecompressionStream('gzip');
    return new Response(new Blob([bytes]).stream().pipeThrough(ds)).arrayBuffer();
  }

  function makeFacetMaterial(THREE, pal) {
    return new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      uniforms: {
        uRoof:  { value: new THREE.Color(pal[0]) },
        uWallL: { value: new THREE.Color(pal[1]) },
        uWallM: { value: new THREE.Color(pal[2]) },
        uWallR: { value: new THREE.Color(pal[3]) }
      },
      vertexShader:
        'varying vec3 vWorldPos;\n' +
        'void main(){\n' +
        '  vec4 wp = modelMatrix * vec4(position, 1.0);\n' +
        '  vWorldPos = wp.xyz;\n' +
        '  gl_Position = projectionMatrix * viewMatrix * wp;\n' +
        '}',
      fragmentShader:
        'uniform vec3 uRoof;\n' +
        'uniform vec3 uWallL;\n' +
        'uniform vec3 uWallM;\n' +
        'uniform vec3 uWallR;\n' +
        'varying vec3 vWorldPos;\n' +
        'void main(){\n' +
        '  vec3 n = normalize(cross(dFdx(vWorldPos), dFdy(vWorldPos)));\n' +
        '  if (!gl_FrontFacing) n = -n;\n' +
        '  vec3 col = abs(n.y) > 0.5 ? uRoof : (n.x < -0.25 ? uWallL : (n.x > 0.25 ? uWallR : uWallM));\n' +
        '  gl_FragColor = vec4(col, 1.0);\n' +
        '  #include <colorspace_fragment>\n' +
        '}'
    });
  }

  function extrudeFootprintRange(THREE, fpBuf, byteStart, byteLength, expectedTris) {
    var dv = new DataView(fpBuf, byteStart, byteLength);
    var pos = new Float32Array(Math.max(9, expectedTris * 9));
    var p = 0, o = 0;
    while (o < byteLength) {
      var header = dv.getUint16(o, true); o += 2;
      var wide = (header & 0x8000) !== 0;
      var n = header & 0x7fff;
      var h = dv.getUint16(o, true) * 0.01; o += 2;
      var x0 = dv.getInt32(o, true); o += 4;
      var z0 = dv.getInt32(o, true); o += 4;
      var xs = new Float32Array(n), zs = new Float32Array(n);
      xs[0] = x0 * 0.01; zs[0] = z0 * 0.01;
      if (wide) {
        for (var i = 1; i < n; i++) {
          xs[i] = (x0 + dv.getInt32(o, true)) * 0.01; o += 4;
          zs[i] = (z0 + dv.getInt32(o, true)) * 0.01; o += 4;
        }
      } else {
        for (var i2 = 1; i2 < n; i2++) {
          xs[i2] = (x0 + dv.getInt16(o, true)) * 0.01; o += 2;
          zs[i2] = (z0 + dv.getInt16(o, true)) * 0.01; o += 2;
        }
      }
      for (var ei = 0; ei < n; ei++) {
        var ej = (ei + 1) % n;
        var ax = xs[ei], az = zs[ei], bx = xs[ej], bz = zs[ej];
        if (Math.hypot(bx - ax, bz - az) < 1e-4) continue;
        pos[p] = ax; pos[p + 1] = 0; pos[p + 2] = az;
        pos[p + 3] = bx; pos[p + 4] = 0; pos[p + 5] = bz;
        pos[p + 6] = bx; pos[p + 7] = h; pos[p + 8] = bz;
        p += 9;
        pos[p] = ax; pos[p + 1] = 0; pos[p + 2] = az;
        pos[p + 3] = bx; pos[p + 4] = h; pos[p + 5] = bz;
        pos[p + 6] = ax; pos[p + 7] = h; pos[p + 8] = az;
        p += 9;
      }
      var contour = new Array(n);
      for (var ci = 0; ci < n; ci++) contour[ci] = new THREE.Vector2(xs[ci], zs[ci]);
      var faces = THREE.ShapeUtils.triangulateShape(contour, []);
      for (var fi = 0; fi < faces.length; fi++) {
        var f = faces[fi];
        pos[p] = xs[f[0]]; pos[p + 1] = h; pos[p + 2] = zs[f[0]];
        pos[p + 3] = xs[f[1]]; pos[p + 4] = h; pos[p + 5] = zs[f[1]];
        pos[p + 6] = xs[f[2]]; pos[p + 7] = h; pos[p + 8] = zs[f[2]];
        p += 9;
      }
    }
    var geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(p === pos.length ? pos : pos.subarray(0, p), 3));
    return geom;
  }

  // ---- Spatial grid chunking for the instanced background buildings ----
  // The 2.39M instances are bucketed into CHUNK_GRID x CHUNK_GRID world tiles and, inside each
  // tile, into a few triangle-count classes. Every (tile, class) pair is ONE instanced draw call
  // whose vertex shader pulls the archetype geometry from a float texture (gl_VertexID) and
  // decodes position/yaw/scale/tint from the original 9-byte quantized stream. Each chunk has a
  // tight bounding sphere so three.js frustum culling skips every tile outside the camera view.
  var CHUNK_GRID = 16;
  var ARCH_TEX_W = 1024;

  var CHUNK_VERTEX_SHADER =
    'uniform highp sampler2D uArch;\n' +
    'uniform int uTexW;\n' +
    'uniform vec4 uQ;\n' +
    'uniform vec3 uSMin;\n' +
    'uniform vec3 uSLog;\n' +
    'uniform vec3 uTints[8];\n' +
    'uniform float uYawStep;\n' +
    'attribute vec2 aXZ;\n' +
    'attribute vec2 aInfo;\n' +
    'attribute vec4 aScale;\n' +
    'varying vec3 vColor;\n' +
    'void main(){\n' +
    '  if (float(gl_VertexID) >= aScale.w) { vColor = vec3(0.0); gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }\n' +
    '  int vi = int(aInfo.y + 0.5) + gl_VertexID;\n' +
    '  vec4 a = texelFetch(uArch, ivec2(vi - (vi / uTexW) * uTexW, vi / uTexW), 0);\n' +
    '  vec3 s = uSMin * exp(uSLog * (aScale.xyz / 255.0));\n' +
    '  float yawIdx = floor(aInfo.x / 8.0);\n' +
    '  int tintIdx = int(aInfo.x - yawIdx * 8.0 + 0.5);\n' +
    '  float yaw = yawIdx * uYawStep;\n' +
    '  float c = cos(yaw); float sn = sin(yaw);\n' +
    // aScale = (sx, sz, sy, vertexCount) -> s = (sx, sz, sy)
    '  float lx = a.x * s.x; float lz = a.z * s.y;\n' +
    '  vec3 wp = vec3(c * lx + sn * lz + uQ.x + aXZ.x * uQ.y, a.y * s.z, -sn * lx + c * lz + uQ.z + aXZ.y * uQ.w);\n' +
    '  float p = a.w;\n' +
    '  float r = floor(p / 65536.0);\n' +
    '  float g = floor((p - r * 65536.0) / 256.0);\n' +
    '  float b = p - r * 65536.0 - g * 256.0;\n' +
    '  vColor = (vec3(r, g, b) / 255.0) * uTints[tintIdx];\n' +
    '  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);\n' +
    '}';

  var CHUNK_FRAGMENT_SHADER =
    'varying vec3 vColor;\n' +
    'void main(){\n' +
    '  gl_FragColor = vec4(vColor, 1.0);\n' +
    '  #include <colorspace_fragment>\n' +
    '}';

  function buildInstancedChunks(THREE, scene, meta, archBuf, instBuf) {
    var q = meta.quantization;
    var archs = meta.archetypes;
    var archCounts = meta.archetypeCounts;
    var totalV = q.totalArchVerts;
    var archPos = new Float32Array(archBuf, 0, totalV * 3);
    var archCol = new Uint8Array(archBuf, totalV * 12, totalV * 3);
    if (totalV > 65535) throw new Error('建筑原型顶点总数超出 u16 索引范围：' + totalV);

    // Archetype vertex texture: xyz = unit-space position, w = packed 24-bit RGB (exact in float32)
    var texH = Math.max(1, Math.ceil(totalV / ARCH_TEX_W));
    var texData = new Float32Array(ARCH_TEX_W * texH * 4);
    for (var v = 0; v < totalV; v++) {
      texData[v * 4] = archPos[v * 3];
      texData[v * 4 + 1] = archPos[v * 3 + 1];
      texData[v * 4 + 2] = archPos[v * 3 + 2];
      texData[v * 4 + 3] = archCol[v * 3] * 65536 + archCol[v * 3 + 1] * 256 + archCol[v * 3 + 2];
    }
    var archTex = new THREE.DataTexture(texData, ARCH_TEX_W, texH, THREE.RGBAFormat, THREE.FloatType);
    archTex.minFilter = THREE.NearestFilter;
    archTex.magFilter = THREE.NearestFilter;
    archTex.generateMipmaps = false;
    archTex.needsUpdate = true;

    // Per-archetype local extents (for conservative chunk bounds) and triangle class
    var nA = archs.length;
    var archR = new Float32Array(nA), archMaxY = new Float32Array(nA), archMinY = new Float32Array(nA);
    var archCls = new Uint8Array(nA);
    var CLASS_LIMITS = [16, 24, Infinity];
    var NCLS = CLASS_LIMITS.length;
    var classMaxTris = [0, 0, 0];
    for (var ai = 0; ai < nA; ai++) {
      var A = archs[ai];
      if (A.vertexCount > 255 || A.vertexStart > 65535) throw new Error('建筑原型超出量化范围：' + A.id);
      var r2 = 0, ymax = -Infinity, ymin = Infinity;
      for (var vv = A.vertexStart; vv < A.vertexStart + A.vertexCount; vv++) {
        var px = archPos[vv * 3], py = archPos[vv * 3 + 1], pz = archPos[vv * 3 + 2];
        if (px * px + pz * pz > r2) r2 = px * px + pz * pz;
        if (py > ymax) ymax = py;
        if (py < ymin) ymin = py;
      }
      archR[ai] = Math.sqrt(r2);
      archMaxY[ai] = ymax;
      archMinY[ai] = Math.min(0, ymin);
      var tris = A.vertexCount / 3;
      var cls = 0;
      while (tris > CLASS_LIMITS[cls]) cls++;
      archCls[ai] = cls;
      if (archCounts[ai] && tris > classMaxTris[cls]) classMaxTris[cls] = tris;
    }

    var count = meta.counts.instances;
    var qx = new Uint16Array(instBuf, 0, count);
    var qz = new Uint16Array(instBuf, count * 2, count);
    var qYawTint = new Uint16Array(instBuf, count * 4, count);
    var qsx = new Uint8Array(instBuf, count * 6, count);
    var qsz = new Uint8Array(instBuf, count * 7, count);
    var qsy = new Uint8Array(instBuf, count * 8, count);

    // Pass 1: chunk key per instance + counts
    var G = CHUNK_GRID;
    var nGroups = G * G * NCLS;
    var keys = new Uint16Array(count);
    var groupCount = new Uint32Array(nGroups);
    var archOf = new Uint8Array(count);
    var off = 0;
    for (var t = 0; t < nA; t++) {
      var c = archCounts[t];
      var clsT = archCls[t];
      for (var j = 0; j < c; j++) {
        var idx = off + j;
        var tx = (qx[idx] * G) >> 16;
        var tz = (qz[idx] * G) >> 16;
        var key = (tz * G + tx) * NCLS + clsT;
        keys[idx] = key;
        archOf[idx] = t;
        groupCount[key]++;
      }
      off += c;
    }
    if (off !== count) throw new Error('建筑实例计数与原型分布不一致');

    var groupStart = new Uint32Array(nGroups + 1);
    for (var gk = 0; gk < nGroups; gk++) groupStart[gk + 1] = groupStart[gk] + groupCount[gk];
    var cursor = groupStart.slice(0, nGroups);

    // Pass 2: scatter compact per-chunk attribute streams + conservative bounds
    var sxLut = new Float32Array(256), szLut = new Float32Array(256), syLut = new Float32Array(256);
    var rSx = q.maxSx / q.minSx, rSz = q.maxSz / q.minSz, rSy = q.maxSy / q.minSy;
    for (var li = 0; li < 256; li++) {
      var f = li / 255;
      sxLut[li] = q.minSx * Math.pow(rSx, f);
      szLut[li] = q.minSz * Math.pow(rSz, f);
      syLut[li] = q.minSy * Math.pow(rSy, f);
    }
    var spanX = (q.maxX - q.minX) / 65535, spanZ = (q.maxZ - q.minZ) / 65535;
    var xzAll = new Uint16Array(count * 2);
    var infoAll = new Uint16Array(count * 2);
    var scaleAll = new Uint8Array(count * 4);
    var bMinX = new Float32Array(nGroups).fill(Infinity), bMaxX = new Float32Array(nGroups).fill(-Infinity);
    var bMinZ = new Float32Array(nGroups).fill(Infinity), bMaxZ = new Float32Array(nGroups).fill(-Infinity);
    var bMinY = new Float32Array(nGroups), bMaxY = new Float32Array(nGroups);
    for (var i = 0; i < count; i++) {
      var k = keys[i];
      var dst = cursor[k]++;
      var at = archOf[i];
      var A2 = archs[at];
      xzAll[dst * 2] = qx[i];
      xzAll[dst * 2 + 1] = qz[i];
      infoAll[dst * 2] = qYawTint[i];
      infoAll[dst * 2 + 1] = A2.vertexStart;
      scaleAll[dst * 4] = qsx[i];
      scaleAll[dst * 4 + 1] = qsz[i];
      scaleAll[dst * 4 + 2] = qsy[i];
      scaleAll[dst * 4 + 3] = A2.vertexCount;
      var cx = q.minX + qx[i] * spanX, cz = q.minZ + qz[i] * spanZ;
      var sx = sxLut[qsx[i]], sz = szLut[qsz[i]], sy = syLut[qsy[i]];
      var rad = archR[at] * (sx > sz ? sx : sz);
      if (cx - rad < bMinX[k]) bMinX[k] = cx - rad;
      if (cx + rad > bMaxX[k]) bMaxX[k] = cx + rad;
      if (cz - rad < bMinZ[k]) bMinZ[k] = cz - rad;
      if (cz + rad > bMaxZ[k]) bMaxZ[k] = cz + rad;
      var yTop = archMaxY[at] * sy, yBot = archMinY[at] * sy;
      if (yTop > bMaxY[k]) bMaxY[k] = yTop;
      if (yBot < bMinY[k]) bMinY[k] = yBot;
    }
    keys = null; archOf = null;

    var material = new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      uniforms: {
        uArch: { value: archTex },
        uTexW: { value: ARCH_TEX_W },
        uQ: { value: new THREE.Vector4(q.minX, spanX, q.minZ, spanZ) },
        uSMin: { value: new THREE.Vector3(q.minSx, q.minSz, q.minSy) },
        uSLog: { value: new THREE.Vector3(Math.log(rSx), Math.log(rSz), Math.log(rSy)) },
        uTints: { value: q.tints.map(function (tc) { return new THREE.Vector3(tc[0] / 255, tc[1] / 255, tc[2] / 255); }) },
        uYawStep: { value: (Math.PI * 2) / 8192 }
      },
      vertexShader: CHUNK_VERTEX_SHADER,
      fragmentShader: CHUNK_FRAGMENT_SHADER
    });

    // One shared dummy position stream per class: its length (= padded vertex count) drives the draw
    var basePos = [];
    for (var bc = 0; bc < NCLS; bc++) {
      basePos.push(classMaxTris[bc] > 0
        ? new THREE.BufferAttribute(new Float32Array(classMaxTris[bc] * 9), 3)
        : null);
    }

    var chunks = [];
    for (var g2 = 0; g2 < nGroups; g2++) {
      var n = groupCount[g2];
      if (!n) continue;
      var clsG = g2 % NCLS;
      var s0 = groupStart[g2];
      var geom = new THREE.InstancedBufferGeometry();
      geom.setAttribute('position', basePos[clsG]);
      geom.setAttribute('aXZ', new THREE.InstancedBufferAttribute(xzAll.subarray(s0 * 2, (s0 + n) * 2), 2));
      geom.setAttribute('aInfo', new THREE.InstancedBufferAttribute(infoAll.subarray(s0 * 2, (s0 + n) * 2), 2));
      geom.setAttribute('aScale', new THREE.InstancedBufferAttribute(scaleAll.subarray(s0 * 4, (s0 + n) * 4), 4));
      geom.instanceCount = n;
      geom.boundingBox = new THREE.Box3(
        new THREE.Vector3(bMinX[g2], bMinY[g2], bMinZ[g2]),
        new THREE.Vector3(bMaxX[g2], bMaxY[g2], bMaxZ[g2])
      );
      geom.boundingSphere = geom.boundingBox.getBoundingSphere(new THREE.Sphere());
      var mesh = new THREE.Mesh(geom, material);
      mesh.frustumCulled = true;
      mesh.matrixAutoUpdate = false;
      mesh.userData = { chunkKey: g2, instances: n };
      scene.add(mesh);
      chunks.push(mesh);
    }

    return { grid: G, classes: NCLS, chunks: chunks.length, instances: count, classMaxTris: classMaxTris.slice() };
  }

  function formatWan(yen) {
    var wan = Math.round(yen / 10000);
    if (wan >= 10000) {
      return (Math.round((wan / 10000) * 100) / 100) + '亿';
    }
    return String(wan).replace(/\B(?=(\d{3})+(?!\d))/g, ',') + '万';
  }

  function paletteForParcel(id) {
    var info = state.landById[id];
    var owned = !!(info && info.owned);
    var selected = id === state.selectedId;
    var hovered = id === state.hoveredId;
    if (owned) return selected ? PARCEL_PALETTES.ownedSel : (hovered ? PARCEL_PALETTES.ownedHov : PARCEL_PALETTES.owned);
    return selected ? PARCEL_PALETTES.selected : (hovered ? PARCEL_PALETTES.hover : PARCEL_PALETTES.default);
  }

  function applyParcelColors() {
    var ids = Object.keys(state.parcelMeshes);
    for (var i = 0; i < ids.length; i++) {
      var id = ids[i];
      var mesh = state.parcelMeshes[id];
      if (!mesh || !mesh.material || !mesh.material.uniforms) continue;
      var pal = paletteForParcel(id);
      var u = mesh.material.uniforms;
      u.uRoof.value.set(pal[0]);
      u.uWallL.value.set(pal[1]);
      u.uWallM.value.set(pal[2]);
      u.uWallR.value.set(pal[3]);
    }
    requestRender();
  }

  function rebuildPinContent() {
    var ids = Object.keys(state.pinEls);
    for (var i = 0; i < ids.length; i++) {
      var id = ids[i];
      var el = state.pinEls[id];
      var info = state.landById[id];
      if (!el || !info) continue;
      el.classList.toggle('is-owned', !!info.owned);
      el.classList.toggle('is-selected', id === state.selectedId);
      var priceEl = el.querySelector('.map-pin-price');
      if (priceEl) priceEl.textContent = formatWan(info.marketValueYen);
    }
  }

  function updatePinsProjection() {
    if (!state.camera || !state.manifest || !state.hostEl) return;
    var w = state.viewportW;
    var h = state.viewportH;
    if (!w || !h) return;

    var THREE = state.THREE;
    var camPos = state.camera.position;
    var target = state.controls ? state.controls.target : new THREE.Vector3();
    var viewDist = camPos.distanceTo(target);
    var v = new THREE.Vector3();
    var parcels = state.manifest.parcels;

    for (var i = 0; i < parcels.length; i++) {
      var p = parcels[i];
      var el = state.pinEls[p.id];
      if (!el) continue;
      var info = state.landById[p.id];
      if (!info) {
        if (state.pinVisible[p.id] !== false) { el.style.display = 'none'; state.pinVisible[p.id] = false; }
        continue;
      }
      var isSelected = p.id === state.selectedId;
      var isOwned = !!info.owned;
      var showWhenFar = isSelected || isOwned || !!FAR_VISIBLE_IDS[p.id];
      if (viewDist > 12500 && !showWhenFar) {
        if (state.pinVisible[p.id] !== false) { el.style.display = 'none'; state.pinVisible[p.id] = false; }
        continue;
      }

      v.set(p.cx, Math.max(18, (p.topY || 24) + 18), p.cz);
      v.project(state.camera);
      if (v.z > 1 || v.z < -1 || v.x < -1.08 || v.x > 1.08 || v.y < -1.08 || v.y > 1.08) {
        if (state.pinVisible[p.id] !== false) { el.style.display = 'none'; state.pinVisible[p.id] = false; }
        continue;
      }
      var sx = Math.round((v.x * 0.5 + 0.5) * w);
      var sy = Math.round((-v.y * 0.5 + 0.5) * h);
      if (state.pinVisible[p.id] !== true) { el.style.display = ''; state.pinVisible[p.id] = true; }
      var xyKey = sx + ',' + sy;
      if (state.pinXY[p.id] !== xyKey) {
        state.pinXY[p.id] = xyKey;
        el.style.transform = 'translate3d(' + sx + 'px,' + sy + 'px,0) translate(-50%,-100%)';
      }
      var zStr = isSelected ? '30' : (isOwned ? '20' : '10');
      if (state.pinZ[p.id] !== zStr) {
        state.pinZ[p.id] = zStr;
        el.style.zIndex = zStr;
      }
    }
  }

  function stopLoop() {
    if (state.rafId) {
      cancelAnimationFrame(state.rafId);
      state.rafId = 0;
    }
  }

  function requestRender() {
    state.needsRender = true;
    state.idleFrames = 0;
    // Never schedule a second rAF while already inside renderLoop or if one is pending
    if (state.inRenderLoop || !state.active || !state.initialized || state.rafId) return;
    state.rafId = requestAnimationFrame(renderLoop);
  }

  function setActive(active) {
    var next = !!active;
    if (state.active === next) return;
    state.active = next;
    if (!next) {
      stopLoop();
      state.interacting = false;
    } else if (state.initialized) {
      requestRender();
    }
  }

  function renderLoop() {
    state.rafId = 0;
    if (!state.active || !state.renderer || !state.scene || !state.camera) return;
    state.inRenderLoop = true;
    try {
      if (state.controls) state.controls.update();
      var p = state.camera.position;
      var t = state.controls ? state.controls.target : { x: 0, y: 0, z: 0 };
      var sig = Math.round(p.x * 100) + ',' + Math.round(p.y * 100) + ',' + Math.round(p.z * 100)
        + '|' + Math.round(t.x * 100) + ',' + Math.round(t.y * 100) + ',' + Math.round(t.z * 100);
      var moved = sig !== state.lastCamSig;
      state.lastCamSig = sig;

      if (moved || state.needsRender || state.interacting) {
        state.renderer.render(state.scene, state.camera);
        var ri = state.renderer.info.render;
        state.lastFrameInfo = { calls: ri.calls, triangles: ri.triangles };
        updatePinsProjection();
        state.needsRender = false;
        state.idleFrames = 0;
      } else {
        state.idleFrames++;
      }
    } finally {
      state.inRenderLoop = false;
    }
    // Single-instance rAF guard: stay warm ~2s for smooth damping, then sleep at 0% GPU
    if (!state.rafId && state.active && (state.interacting || moved || state.idleFrames < 120)) {
      state.rafId = requestAnimationFrame(renderLoop);
    }
  }

  function resizeToHost() {
    if (!state.hostEl || !state.renderer || !state.camera) return;
    var w = state.hostEl.clientWidth || 800;
    var h = state.hostEl.clientHeight || 520;
    state.viewportW = w;
    state.viewportH = h;
    state.camera.aspect = w / h;
    state.camera.updateProjectionMatrix();
    state.renderer.setSize(w, h, false);
    requestRender();
  }

  function attachDom(hostEl, overlayEl) {
    state.hostEl = hostEl;
    state.overlayEl = overlayEl;
    if (state.renderer && state.renderer.domElement && hostEl) {
      hostEl.innerHTML = '';
      hostEl.appendChild(state.renderer.domElement);
      resizeToHost();
      if (state.resizeObserver) state.resizeObserver.disconnect();
      if (typeof ResizeObserver !== 'undefined') {
        state.resizeObserver = new ResizeObserver(resizeToHost);
        state.resizeObserver.observe(hostEl);
      }
    }
    if (overlayEl && state.manifest) {
      overlayEl.innerHTML = '';
      var ids = Object.keys(state.pinEls);
      for (var i = 0; i < ids.length; i++) {
        overlayEl.appendChild(state.pinEls[ids[i]]);
      }
      rebuildPinContent();
    }
  }

  function showFallbackBanner(hostEl, msg) {
    if (!hostEl) return;
    hostEl.innerHTML = '<div class="land-3d-fallback">'
      + '<strong>3D 地图加载失败</strong>'
      + '<p>' + msg + '</p>'
      + '<small>右侧 60 地块分区列表与买地/卖地操作仍完全可用。</small>'
      + '</div>';
  }

  function focusParcel(parcelId) {
    if (!state.manifest || !state.camera || !state.controls) return;
    var p = state.manifest.parcels.find(function (item) { return item.id === parcelId; });
    if (!p) return;
    var topY = p.topY || 24;
    state.controls.target.set(p.cx, Math.min(30, topY * 0.35), p.cz);
    state.camera.position.set(p.cx - 420, Math.max(720, topY * 3.5 + 520), p.cz + 1100);
    state.controls.update();
    requestRender();
  }

  function flyPreset(presetKey) {
    var preset = PRESET_COORDS[presetKey] || PRESET_COORDS.full;
    if (!state.camera || !state.controls) return;
    var pt = lonLatToWorld(preset.lon, preset.lat);
    state.controls.target.set(pt.x, 0, pt.z);
    state.camera.position.set(pt.x + preset.dx, preset.dy, pt.z + preset.dz);
    state.controls.update();
    requestRender();
  }

  function setLoadingText(hostEl, text) {
    if (!hostEl) return;
    var el = hostEl.querySelector('.land-3d-loading');
    if (el) el.textContent = text;
  }

  async function initScene(hostEl, overlayEl) {
    if (state.loading || state.initialized) return;
    state.loading = true;
    hostEl.innerHTML = '<div class="land-3d-loading">正在加载大东京–横滨全 3D 建筑地图（215 万栋）…</div>';

    try {
      await Promise.all([
        loadScriptOnce('lib/three-bundle.js'),
        loadScriptOnce('img/map3d/v10-core.js'),
        loadScriptOnce('img/map3d/v10-vector.js'),
        loadScriptOnce('img/map3d/v10-instances.js')
      ]);

      var bundle = window.THREE_BUNDLE;
      var pack = window.__MAP3D_V10__;
      if (!bundle || !bundle.THREE || !bundle.OrbitControls) {
        throw new Error('缺少 Three.js 本地运行包（请先运行 npm run map:three-bundle）');
      }
      if (!pack || !pack.meta || !pack.vectorB64 || !pack.instancesB64) {
        throw new Error('缺少 v10 3D 地图资源包（请先运行 npm run map:bake）');
      }

      var THREE = bundle.THREE;
      var OrbitControls = bundle.OrbitControls;
      state.THREE = THREE;
      var meta = pack.meta;
      state.manifest = meta;

      setLoadingText(hostEl, '正在解压矢量底图与 215 万栋建筑数据…');
      var decoded = await Promise.all([
        decodeB64Gz(pack.vectorB64),
        decodeB64Gz(pack.skylineFpB64),
        decodeB64Gz(pack.parcelsFpB64),
        decodeB64Gz(pack.exactFpB64),
        decodeB64Gz(pack.archetypesB64),
        decodeB64Gz(pack.instancesB64)
      ]);
      // Release large base64 strings immediately after decoding
      pack.vectorB64 = pack.skylineFpB64 = pack.parcelsFpB64 = pack.exactFpB64 = pack.archetypesB64 = pack.instancesB64 = null;

      var vecBuf = decoded[0];
      var skyFpBuf = decoded[1];
      var parFpBuf = decoded[2];
      var exactFpBuf = decoded[3];
      var archBuf = decoded[4];
      var instBuf = decoded[5];

      var renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
      renderer.setClearColor(0x0b0e11, 1);
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
      renderer.domElement.style.display = 'block';
      renderer.domElement.style.touchAction = 'none';
      state.renderer = renderer;

      var scene = new THREE.Scene();
      scene.background = new THREE.Color('#0b0e11');
      state.scene = scene;

      var camera = new THREE.PerspectiveCamera(42, 16 / 10, 30, 250000);
      state.camera = camera;

      var controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = true;
      controls.dampingFactor = 0.09;
      controls.screenSpacePanning = false;
      controls.minDistance = 50;
      controls.maxDistance = 180000;
      controls.minPolarAngle = 0.12;
      controls.maxPolarAngle = Math.PI * 0.49;
      controls.zoomSpeed = 1.1;
      controls.addEventListener('start', function () { state.interacting = true; requestRender(); });
      controls.addEventListener('change', requestRender);
      controls.addEventListener('end', function () { state.interacting = false; requestRender(); });
      state.controls = controls;
      flyPreset('marunouchi');

      // Dark land base apron sized exactly to the clipped sandbox world extent
      var apronW = (meta.world && meta.world.widthM) ? meta.world.widthM : 34000;
      var apronH = (meta.world && meta.world.heightM) ? meta.world.heightM : 35000;
      var apron = new THREE.Mesh(
        new THREE.PlaneGeometry(apronW, apronH),
        new THREE.MeshBasicMaterial({ color: 0x111922, depthWrite: false })
      );
      apron.rotation.x = -Math.PI / 2;
      apron.position.set(
        meta.world && meta.world.minX != null ? (meta.world.minX + meta.world.maxX) * 0.5 : 0,
        -0.35,
        meta.world && meta.world.minZ != null ? (meta.world.minZ + meta.world.maxZ) * 0.5 : 0
      );
      apron.renderOrder = -100;
      scene.add(apron);

      // 1. True vector base (sea, islands, green, inland water, seawalls, roads, railways)
      // Strict painter's order (renderOrder) + depthWrite=false -> zero ground Z-fighting.
      var vMeta = meta.vector;
      var vScale = vMeta.coordScale;
      for (var gi = 0; gi < vMeta.groups.length; gi++) {
        var g = vMeta.groups[gi];
        var qv = new Int16Array(vecBuf, g.vertByteOffset, g.vertCount * 2);
        var vPos = new Float32Array(g.vertCount * 3);
        for (var vi = 0; vi < g.vertCount; vi++) {
          vPos[vi * 3] = qv[vi * 2] * vScale;
          vPos[vi * 3 + 1] = 0;
          vPos[vi * 3 + 2] = qv[vi * 2 + 1] * vScale;
        }
        var vIdx = g.indexType === 'u16'
          ? new Uint16Array(vecBuf, g.indexByteOffset, g.indexCount)
          : new Uint32Array(vecBuf, g.indexByteOffset, g.indexCount);
        var vGeom = new THREE.BufferGeometry();
        vGeom.setAttribute('position', new THREE.BufferAttribute(vPos, 3));
        vGeom.setIndex(new THREE.BufferAttribute(vIdx.slice(), 1));
        var vMesh = new THREE.Mesh(vGeom, new THREE.MeshBasicMaterial({
          color: g.color,
          side: THREE.DoubleSide,
          depthWrite: false,
          depthTest: true
        }));
        vMesh.position.y = -0.25;
        vMesh.frustumCulled = false;
        vMesh.renderOrder = g.order != null ? g.order : -10;
        scene.add(vMesh);
      }

      // 2. Skyline & exact fallback (2D footprint real-time extrusion + dFdx/dFdy facet shader)
      var greyFacetMat = makeFacetMaterial(THREE, ['#96a4b2', '#7a8896', '#6b7885', '#596571']);
      var skyMesh = new THREE.Mesh(extrudeFootprintRange(THREE, skyFpBuf, 0, skyFpBuf.byteLength, meta.counts.skylineTriangles), greyFacetMat);
      skyMesh.frustumCulled = false;
      scene.add(skyMesh);

      var exactMesh = new THREE.Mesh(extrudeFootprintRange(THREE, exactFpBuf, 0, exactFpBuf.byteLength, meta.counts.exactTriangles), greyFacetMat);
      exactMesh.frustumCulled = false;
      scene.add(exactMesh);

      // 3. 60 individually colored & raycast-pickable 3D parcel groups
      var parcelMeshes = {};
      var parcelMeshList = [];
      var pinEls = {};
      for (var pi = 0; pi < meta.parcels.length; pi++) {
        var p = meta.parcels[pi];
        if (p.byteLength > 0 && p.triangles > 0) {
          var pGeom = extrudeFootprintRange(THREE, parFpBuf, p.byteOffset, p.byteLength, p.triangles);
          pGeom.computeBoundingSphere();
          var pMat = makeFacetMaterial(THREE, PARCEL_PALETTES.default);
          var pMesh = new THREE.Mesh(pGeom, pMat);
          pMesh.frustumCulled = false;
          pMesh.userData = { parcelId: p.id };
          scene.add(pMesh);
          parcelMeshes[p.id] = pMesh;
          parcelMeshList.push(pMesh);
        }

        var pin = document.createElement('button');
        pin.type = 'button';
        pin.className = 'map-pin-callout';
        pin.setAttribute('data-parcel-id', p.id);
        pin.innerHTML = '<span class="map-pin-dot" aria-hidden="true"></span>'
          + '<span class="map-pin-name">' + p.name + '</span>'
          + '<span class="map-pin-price"></span>';
        pin.addEventListener('click', (function (pid) {
          return function (ev) {
            ev.stopPropagation();
            if (typeof state.onSelect === 'function') state.onSelect(pid, false);
          };
        })(p.id));
        pinEls[p.id] = pin;
      }

      // 4. 2.39M instanced background buildings: spatial grid chunks (frustum-culled per chunk)
      //    with GPU-side decoding of the quantized per-instance stream.
      state.chunkStats = buildInstancedChunks(THREE, scene, meta, archBuf, instBuf);

      state.parcelMeshes = parcelMeshes;
      state.parcelMeshList = parcelMeshList;
      state.pinEls = pinEls;

      // Raycasting for direct 3D parcel click & hover
      var raycaster = new THREE.Raycaster();
      var pointer = new THREE.Vector2();
      var domEl = renderer.domElement;

      function hitParcel(ev) {
        var rect = domEl.getBoundingClientRect();
        pointer.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
        pointer.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointer, camera);
        var hits = raycaster.intersectObjects(state.parcelMeshList, false);
        return hits.length ? hits[0].object.userData.parcelId : null;
      }

      domEl.addEventListener('pointerdown', function (ev) {
        state.pointerDownPos = { x: ev.clientX, y: ev.clientY };
      });
      domEl.addEventListener('pointerup', function (ev) {
        if (!state.pointerDownPos) return;
        var dist = Math.hypot(ev.clientX - state.pointerDownPos.x, ev.clientY - state.pointerDownPos.y);
        state.pointerDownPos = null;
        if (dist > 6) return;
        var pid = hitParcel(ev);
        if (pid && typeof state.onSelect === 'function') {
          state.onSelect(pid, false);
        }
      });
      domEl.addEventListener('pointermove', function (ev) {
        if (state.interacting || ev.buttons !== 0) return;
        var now = performance.now();
        if (now - state.lastHoverTs < 40) return;
        state.lastHoverTs = now;
        var pid = hitParcel(ev);
        if (pid !== state.hoveredId) {
          state.hoveredId = pid;
          domEl.style.cursor = pid ? 'pointer' : 'grab';
          applyParcelColors();
        }
      });
      domEl.addEventListener('wheel', function (ev) {
        ev.preventDefault();
      }, { passive: false });

      state.initialized = true;
      state.loading = false;
      window.__LAND_MAP_3D_READY__ = true;
      attachDom(state.hostEl || hostEl, state.overlayEl || overlayEl);
      applyParcelColors();
      rebuildPinContent();
      requestRender();
    } catch (err) {
      state.loading = false;
      state.failedReason = err && err.message ? err.message : String(err);
      window.__LAND_MAP_3D_ERROR__ = state.failedReason;
      showFallbackBanner(state.hostEl || hostEl, state.failedReason);
    }
  }

  G.landMap3d = {
    mount: function (hostEl, overlayEl, landList, selectedId, onSelect) {
      state.onSelect = onSelect;
      state.selectedId = selectedId;
      state.landById = {};
      for (var i = 0; i < landList.length; i++) {
        state.landById[landList[i].parcelId] = landList[i];
      }
      setActive(true);
      if (state.failedReason) {
        showFallbackBanner(hostEl, state.failedReason);
        return;
      }
      if (state.initialized) {
        attachDom(hostEl, overlayEl);
        applyParcelColors();
        rebuildPinContent();
        requestRender();
        return;
      }
      state.hostEl = hostEl;
      state.overlayEl = overlayEl;
      initScene(hostEl, overlayEl);
    },
    setActive: setActive,
    sync: function (landList, selectedId) {
      state.selectedId = selectedId;
      state.landById = {};
      for (var i = 0; i < landList.length; i++) {
        state.landById[landList[i].parcelId] = landList[i];
      }
      if (state.initialized) {
        applyParcelColors();
        rebuildPinContent();
      }
    },
    focusParcel: focusParcel,
    flyPreset: flyPreset,
    // Debug-only read-out: chunk layout + draw calls / triangles of the last rendered frame
    getStats: function () {
      return {
        chunk: state.chunkStats || null,
        lastFrame: state.lastFrameInfo || null
      };
    }
  };
})(window.Game = window.Game || {});
