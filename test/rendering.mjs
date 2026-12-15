import * as assert from 'node:assert/strict';
import * as mock from './mock.js';
import { Edge, Graph, TileManager, ViewportObserver } from '../source/grapher.js';
import { TextLayoutService } from '../source/text-layout-service.js';
import { Graph as ViewGraph } from '../source/view.js';
import { layout } from '../source/dagre.js';
import { test } from 'node:test';

test('expanded containers with unequal branch depths keep finite routes and their original endpoints', () => {
    for (const rankdir of ['TB', 'LR', 'BT', 'RL']) {
        for (const nested of [false, true]) {
            const nodes = [
                { v: 'a', parent: 'block', width: 80, height: 30 },
                { v: 'b', parent: 'block', width: 80, height: 30 },
                { v: 'c', width: 80, height: 30 },
                { v: 'd', width: 80, height: 30 },
                { v: 'block', width: 0, height: 0, headerWidth: 100, headerHeight: 30, ...(nested ? { parent: 'outer' } : {}) },
                ...(nested ? [{ v: 'outer', width: 0, height: 0, headerWidth: 110, headerHeight: 30 }] : [])
            ];
            const edges = [{ v: 'b', w: 'c' }, { v: 'a', w: 'd' }, { v: 'c', w: 'd' }];
            layout(nodes, edges, { rankdir }, {});
            assert.deepEqual(edges.map(({ v, w }) => [v, w]), [['b', 'c'], ['a', 'd'], ['c', 'd']]);
            const byId = new Map(nodes.map((node) => [node.v, node]));
            for (const node of nodes) {
                assert.ok([node.x, node.y, node.width, node.height].every(Number.isFinite));
                if (node.parent) {
                    const parent = byId.get(node.parent);
                    assert.ok(Math.abs(node.x - parent.x) + node.width / 2 <= parent.width / 2 + 1e-6);
                    assert.ok(Math.abs(node.y - parent.y) + node.height / 2 <= parent.height / 2 + 1e-6);
                }
            }
            for (const edge of edges) {
                assert.ok(edge.points.length >= 2);
                assert.ok(edge.points.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y)));
                for (const [point, node] of [[edge.points[0], byId.get(edge.v)], [edge.points.at(-1), byId.get(edge.w)]]) {
                    assert.ok(Math.abs(Math.abs(point.x - node.x) - node.width / 2) < 1e-6 ||
                        Math.abs(Math.abs(point.y - node.y) - node.height / 2) < 1e-6);
                }
            }
        }
    }
});

test('long fan-out connections keep their endpoints and labels without unbounded routing chains', { timeout: 20000 }, () => {
    for (const rankdir of ['TB', 'LR']) {
        const nodes = Array.from({ length: 400 }, (_, i) => ({ v: String(i), width: 80 + i % 3, height: 30 + i % 5 }));
        const edges = nodes.slice(1).map((node, i) => ({ v: String(i), w: node.v }));
        edges.push(...nodes.slice(2).map((node) => ({ v: '0', w: node.v, width: 24, height: 10, labelpos: 'r' })));
        edges.push({ v: '399', w: '1', width: 16, height: 8, labelpos: 'l' });
        const endpoints = edges.map(({ v, w }) => [v, w]);
        const groups = rankdir === 'LR' ? [{ v: 'group0', width: 0, height: 0 }, { v: 'group1', width: 0, height: 0 }] : [];
        if (groups.length) {
            for (let i = 0; i < nodes.length; i++) {
                nodes[i].parent = groups[i < 200 ? 0 : 1].v;
            }
        }
        layout([...nodes, ...groups], edges, { rankdir, ranker: 'longest-path' }, {});
        assert.deepEqual(edges.map(({ v, w }) => [v, w]), endpoints);
        const horizontal = rankdir === 'LR';
        const primary = horizontal ? 'x' : 'y';
        for (let i = 1; i < nodes.length; i++) {
            assert.ok(nodes[i][primary] > nodes[i - 1][primary]);
        }
        assert.equal(edges.at(-2).points.length, 6, 'The longest forward edge needs only four bends and two endpoints.');
        const reversed = edges.at(-1);
        assert.ok(reversed.points[0][primary] > reversed.points.at(-1)[primary], 'Cycle arrows retain their original direction.');
        const outside = Math.max(...nodes.map((node) => horizontal ? node.y + node.height / 2 : node.x + node.width / 2));
        for (const edge of [edges.at(-2), reversed]) {
            assert.equal(edge._pathStyle, 'orthogonal');
            assert.ok(horizontal ? edge.y - edge.height / 2 >= outside : edge.x - edge.width / 2 >= outside);
        }
        for (const edge of edges) {
            assert.ok(edge.points.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y)));
            assert.ok(!edge.width || (Number.isFinite(edge.x) && Number.isFinite(edge.y)));
            const source = nodes[Number(edge.v)];
            const target = nodes[Number(edge.w)];
            for (const [point, node] of [[edge.points[0], source], [edge.points.at(-1), target]]) {
                const dx = Math.abs(point.x - node.x);
                const dy = Math.abs(point.y - node.y);
                assert.ok(Math.abs(dx - node.width / 2) < 1e-6 || Math.abs(dy - node.height / 2) < 1e-6);
            }
        }
    }
});

test('layout bounds include connection routes and labels beyond node bounds', async () => {
    const graph = new Graph(false);
    graph.options = { direction: 'vertical' };
    graph.setNode({ name: 'a', width: 80, height: 30, layout() {} });
    graph.setNode({ name: 'b', width: 80, height: 30, layout() {} });
    graph.setEdge({ v: 'a', w: 'b', width: 40, height: 10 });
    await graph.layout({ async request(message) {
        Object.assign(message.nodes[0], { x: 50, y: 20 });
        Object.assign(message.nodes[1], { x: 50, y: 120 });
        Object.assign(message.edges[0], { points: [{ x: 50, y: 35 }, { x: 500, y: 70 }, { x: 50, y: 105 }], x: 600, y: 70, _pathStyle: 'orthogonal' });
        return message;
    } });
    assert.deepEqual(graph._layoutBounds, { x: 10, y: 5, width: 610, height: 130 });
    const snapshot = graph.getLayoutSnapshot();
    assert.equal(snapshot.edges[0]._pathStyle, 'orthogonal');
    delete graph.edge('a', 'b').label._pathStyle;
    assert.equal(graph.applyLayout(snapshot.nodes, snapshot.edges, snapshot.bounds), true);
    assert.equal(graph.edge('a', 'b').label._pathStyle, 'orthogonal');
    snapshot.edges[0]._pathStyle = 'invalid';
    assert.equal(graph.applyLayout(snapshot.nodes, snapshot.edges, snapshot.bounds), false);
});

test('initial view centers a real input when graph inputs are far apart', () => {
    const element = { setAttribute() {} };
    let centered = null;
    const graph = { options: { direction: 'vertical' }, _canvasElement: { ...element,
        getBBox: () => ({ x: 0, y: 0, width: 20000, height: 20000 }) },
    _originElement: element, _backgroundElement: element,
    _containerElement: { clientWidth: 800, clientHeight: 600 },
    _updateZoom() {}, isViewportCullingEnabled: () => false,
    _scrollToGraphBounds(bounds) {
        centered = bounds;
    } };
    graph._inputNodes = [{ x: 10000, y: 20000, width: 80, height: 30 }, { x: 100, y: 20, width: 80, height: 30 }];
    ViewGraph.prototype.restore.call(graph, null);
    assert.deepEqual(centered, { x: 60, y: 5, width: 80, height: 30 });
    graph.options.direction = 'horizontal';
    graph._inputNodes[0].x = 10;
    ViewGraph.prototype.restore.call(graph, null);
    assert.deepEqual(centered, { x: -30, y: 19985, width: 80, height: 30 });
    graph._inputNodes = [{ x: 100, y: 20, width: 80, height: 30 }, { x: 200, y: 20, width: 80, height: 30 }];
    ViewGraph.prototype.restore.call(graph, null);
    assert.deepEqual(centered, { x: 60, y: 5, width: 180, height: 30 });
});

test('graph centering is restored before navigation resumes and skipped for superseded renders', async () => {
    const { View } = await import('../source/view.js');
    let shown = false;
    const restored = [];
    const target = { restore(state) {
        assert.equal(shown, true);
        restored.push(state);
    } };
    const state = { _target: target, _updateGeneration: 1, render: async () => '', activeTarget: {}, activeSignature: null,
        show() {
            shown = true;
        }, _updateDtypeLegend() {}, _select: { update() {} },
        _element: () => ({ children: [], style: {}, setAttribute() {} }) };
    const saved = { zoom: 0.5, context: {} };
    await View.prototype._updatePath.call(state, {}, [{ target: {}, state: saved }], 1);
    assert.deepEqual(restored, [saved]);
    const superseded = View.prototype._updatePath.call(state, {}, [{ target: {} }], 1);
    state._updateGeneration++;
    await superseded;
    assert.deepEqual(restored, [saved]);
});

test('continuous panning updates once per frame with the latest viewport', () => {
    const frames = new Map();
    let next = 0;
    globalThis.requestAnimationFrame = (callback) => {
        const id = next++;
        frames.set(id, callback);
        return id;
    };
    globalThis.cancelAnimationFrame = (id) => frames.delete(id);
    const updates = [];
    const observer = new ViewportObserver((viewport) => updates.push(viewport));
    const viewport = (x) => ({ x, y: 0, width: 800, height: 600, zoom: 1 });
    const flush = () => {
        const pending = Array.from(frames.values());
        frames.clear();
        pending.forEach((callback) => callback());
    };
    try {
        observer.observe(viewport(0));
        observer.observe(viewport(100));
        observer.observe(viewport(200));
        assert.equal(frames.size, 1);
        flush();
        assert.deepEqual(updates.map((value) => value.x), [200]);
        observer.observe(viewport(300));
        observer.observe(viewport(400));
        flush();
        assert.deepEqual(updates.map((value) => value.x), [200, 400]);
        observer.observe(viewport(410));
        assert.equal(frames.size, 0);
        observer.observe(viewport(500));
        observer.observe(viewport(400));
        flush();
        assert.equal(updates.at(-1).x, 400);
        observer.observe(viewport(600));
        observer.disconnect();
        assert.equal(frames.size, 0);
        observer.observe(viewport(0));
        observer.disconnect();
        assert.equal(frames.size, 0);
    } finally {
        observer.disconnect();
        delete globalThis.requestAnimationFrame;
        delete globalThis.cancelAnimationFrame;
    }
});

test('overview labels keep a readable size and avoid nearby labels without loading node data', () => {
    const graph = new Graph(false);
    graph.enableViewportCulling();
    graph.configureDeferredRendering({ estimatedNodeSizeThreshold: 0 });
    const nodes = [0, 10, 2000].map((x, i) => ({ name: String(i), x, y: 0, _overviewType: 'MatMul' }));
    nodes.forEach((node) => graph.setNode(node));
    graph._tileManager.queryViewport = () => ({ nodes: new Set(['0', '1', '2']), edges: new Set() });
    let size = '';
    graph._nodeGroupElement = { style: { setProperty(name, value) {
        size = value;
    } } };
    graph.updateViewportVisibility({ x: 0, y: 0, width: 3000, height: 600, zoom: 0.2 });
    assert.equal(size, '60px');
    assert.deepEqual(nodes.map((node) => node._overviewLabelVisible), [true, false, true]);
});

test('viewport scheduling works and cancels without animation-frame APIs', (context) => {
    context.mock.timers.enable({ apis: ['setTimeout'] });
    const updates = [];
    const observer = new ViewportObserver((viewport) => updates.push(viewport));
    const viewport = { x: 0, y: 0, width: 800, height: 600, zoom: 1 };
    observer.observe(viewport);
    observer.observe({ ...viewport, x: 200 });
    context.mock.timers.tick(0);
    assert.equal(updates.length, 1);
    assert.equal(updates[0].x, 200);
    observer.observe({ ...viewport, x: 400 });
    observer.disconnect();
    context.mock.timers.tick(0);
    assert.equal(updates.length, 1);
});

test('diagonal edges index path tiles without filling empty bounding-box tiles', () => {
    const manager = new TileManager(100);
    manager.addEdge('diagonal', [{ x: 10, y: 10 }, { x: 30010, y: 30010 }]);
    assert.ok(manager.getTileInfo().tileCount < 1000);
    assert.equal(manager.queryViewport({ x: 15000, y: 15000, width: 100, height: 100 }, 0).edges.has('diagonal'), true);
    assert.equal(manager.queryViewport({ x: 10, y: 15000, width: 100, height: 100 }, 0).edges.has('diagonal'), false);
});

test('long orthogonal routes index their segments without filling the enclosed area', () => {
    const manager = new TileManager(100);
    manager.addEdge('route', [{ x: 0, y: 0 }, { x: 100000, y: 0 }, { x: 100000, y: 100000 }, { x: 0, y: 100000 }], null, 'orthogonal');
    assert.ok(manager.getTileInfo().tileCount < 8000);
    assert.equal(manager.queryViewport({ x: 50000, y: 50000, width: 100, height: 100 }, 0).edges.has('route'), false);
    assert.equal(manager.queryViewport({ x: 100000, y: 50000, width: 100, height: 100 }, 0).edges.has('route'), true);
});

test('curve indexing contains sampled SVG curves, including bends and negative coordinates', () => {
    const paths = [
        [{ x: -800, y: -100 }, { x: 700, y: -600 }, { x: -500, y: 900 }, { x: 900, y: 600 }],
        [{ x: 0, y: 0 }, { x: 0, y: 1000 }, { x: 1000, y: 1000 }],
        [{ x: -200, y: -200 }, { x: -200, y: -200 }],
        [{ x: 10, y: 10 }]
    ];
    for (const points of paths) {
        for (const style of ['basis', 'orthogonal']) {
            const manager = new TileManager(50);
            manager.addEdge('curve', points, null, style);
            const path = style === 'basis' ? new Edge.Curve(points).path.data : new Edge.Polyline(points, 30).path.data;
            let start = null;
            for (const match of path.matchAll(/([MLCQ])([^MLCQ]*)/g)) {
                const values = match[2].split(',').map(Number);
                const controls = Array.from({ length: values.length / 2 }, (_, i) => ({ x: values[i * 2], y: values[i * 2 + 1] }));
                if (match[1] === 'M') {
                    start = controls[0];
                } else {
                    for (let sample = 0; sample <= 100; sample++) {
                        const t = sample / 100;
                        let level = [start, ...controls];
                        while (level.length > 1) {
                            const previous = level;
                            level = previous.slice(1).map((point, i) => ({ x: (1 - t) * previous[i].x + t * point.x, y: (1 - t) * previous[i].y + t * point.y }));
                        }
                        const point = level[0];
                        assert.equal(manager.queryViewport({ ...point, width: 0, height: 0 }, 0).edges.has('curve'), true, `${style} missed ${JSON.stringify(point)}`);
                    }
                    start = controls.at(-1);
                }
            }
            assert.equal(manager.queryViewport({ ...points[0], width: 0, height: 0 }, 0).edges.has('curve'), true);
        }
    }
});

test('tile coordinates do not alias outside the packed range and overview scans occupied tiles', () => {
    const manager = new TileManager(1);
    manager.addNode('near', { x: 0, y: 0, width: 0, height: 0 });
    manager.addNode('far', { x: 65536, y: -65536, width: 0, height: 0 });
    assert.deepEqual(Array.from(manager.queryViewport({ x: 0, y: 0, width: 0, height: 0 }, 0).nodes), ['near']);
    assert.deepEqual(Array.from(manager.queryViewport({ x: 65536, y: -65536, width: 0, height: 0 }, 0).nodes), ['far']);
    let lookups = 0;
    const get = manager._tiles.get.bind(manager._tiles);
    manager._tiles.get = (key) => {
        lookups++; return get(key);
    };
    assert.deepEqual(Array.from(manager.queryViewport({ x: -100000, y: -100000, width: 200000, height: 200000 }, 0).nodes).sort(), ['far', 'near']);
    assert.equal(lookups, 0);
    assert.throws(() => new TileManager(0), /tile size/);
    assert.throws(() => manager.addEdge('invalid', [{ x: Infinity, y: 0 }]), /coordinates/);
});

test('tile indexing reuses the rendered boundary points without changing SVG routing', () => {
    const curve = 'M13.275862068965518,15L44.39655172413793,62.5C75.51724137931035,110,137.75862068965517,205,235.54597701149427,285.8333333333333C333.3333333333333,366.6666666666667,466.6666666666667,433.3333333333333,582.8333333333334,549.1666666666666C699,665,798,830,847.5,912.5L897,995';
    const orthogonal = 'M13.275862068965518,15L183.55921228067382,274.9061661126074Q200,300,226.83281572999746,313.41640786499875L573.1671842700025,486.58359213500125Q600,500,615.4348726628258,525.7247877713763L897,995';
    const edge = new Edge({ x: 10, y: 10, width: 20, height: 10 }, { x: 900, y: 1000, width: 20, height: 10 });
    edge.points = [{ x: 20, y: 15 }, { x: 200, y: 300 }, { x: 600, y: 500 }, { x: 890, y: 995 }];
    let path = '';
    edge.element = { setAttribute(name, value) {
        if (name === 'd') {
            path = value;
        }
    } };
    edge.hitTest = { setAttribute() {} };
    edge.update();
    assert.equal(path, curve);
    edge._pathStyle = 'orthogonal';
    edge.update();
    assert.equal(path, orthogonal);
});

test('metadata-based graph measurement waits for fonts without forced frames or DOM reflow', async () => {
    let frames = 0;
    let fontsReady = false;
    const graph = {
        host: { document: { fonts: { ready: Promise.resolve().then(() => {
            fontsReady = true;
        }) } },
        window: { requestAnimationFrame() {
            frames++;
        }, getComputedStyle() {
            throw new Error('Unexpected style measurement');
        } } },
        edges: new Map(), nodes: new Map(), useEstimatedNodeSizes: () => true,
        _containerElement: {}, _canvasElement: { getBBox() {
            throw new Error('Unexpected canvas reflow');
        } }
    };
    await ViewGraph.prototype.measure.call(graph);
    assert.equal(fontsReady, true);
    assert.equal(frames, 0);
});

test('edge labels remain visible when their bounds extend beyond the curve tiles', () => {
    const manager = new TileManager(100);
    manager.addEdge('labelled', [{ x: 10, y: 10 }, { x: 10, y: 500 }], { x: 200, y: 200, width: 400, height: 30 });
    assert.equal(manager.queryViewport({ x: 550, y: 210, width: 20, height: 10 }, 0).edges.has('labelled'), true);
    assert.equal(manager.queryViewport({ x: 700, y: 210, width: 20, height: 10 }, 0).edges.has('labelled'), false);
});

test('crossing edges with locked geometry do not materialize distant endpoint nodes', () => {
    const graph = new Graph(false);
    graph.enableViewportCulling(true, 100);
    const from = { name: 'from', x: 0, y: 0, width: 100, height: 50, _geometryLocked: true };
    const to = { name: 'to', x: 100000, y: 0, width: 100, height: 50, _geometryLocked: true };
    graph.setNode(from);
    graph.setNode(to);
    const edge = new Edge(from, to);
    edge.v = from.name;
    edge.w = to.name;
    edge.points = [{ x: 0, y: 0 }, { x: 100000, y: 0 }];
    graph.setEdge(edge);
    graph.populateTiles();
    const viewport = { x: 50000, y: -50, width: 100, height: 100 };
    const delta = graph.updateViewportVisibility(viewport);
    assert.equal(delta.addedEdges.size, 1);
    assert.equal(graph._visibleNodes.size, 0);
    from._geometryLocked = false;
    to._geometryLocked = false;
    assert.equal(graph.updateViewportVisibility(viewport).addedNodes.size, 2);
});

test('model validation DOM provides a finite viewport through zoom and scrolling', () => {
    const host = new mock.Host({});
    const container = host.document.getElementById('target');
    const origin = host.document.createElementNS('http://www.w3.org/2000/svg', 'g');
    origin.setAttribute('transform', 'translate(100, 100) scale(1)');
    const graph = {
        view: { options: { direction: 'vertical' } },
        _containerElement: container, _originElement: origin,
        _canvasElement: { style: {} }, _width: 2000, _height: 3000, _zoom: 1
    };
    ViewGraph.prototype._updateZoom.call(graph, 0.5);
    const viewport = ViewGraph.prototype._getViewportBounds.call(graph);
    assert.ok(Object.values(viewport).every(Number.isFinite));
    assert.equal(viewport.width, 2048);
    assert.equal(viewport.height, 1536);
    graph._getOriginTranslate = ViewGraph.prototype._getOriginTranslate;
    ViewGraph.prototype._scrollToGraphBounds.call(graph, { x: 2000, y: 3000, width: 100, height: 100 }, 'auto');
    assert.equal(container.scrollLeft, 563);
    assert.equal(container.scrollTop, 1191);
    container.scrollTo({ left: -100 });
    assert.equal(container.scrollLeft, 0);
    assert.equal(container.scrollTop, 1191);
    assert.ok(Object.values(ViewGraph.prototype._getViewportBounds.call(graph)).every(Number.isFinite));
});

test('search centers layout bounds at any zoom and viewport width even with misleading rendered bounds', () => {
    const value = {};
    for (const zoom of [0.5, 1, 2]) {
        for (const width of [400, 800, 1600]) {
            for (const x of [20, 600, 10000]) {
                const container = { clientWidth: width, clientHeight: 600, scrollTo({ left, top, behavior }) {
                    this.scrollLeft = Math.max(0, left);
                    this.scrollTop = Math.max(0, top);
                    assert.equal(behavior, 'instant');
                } };
                const graph = Object.assign(Object.create(ViewGraph.prototype), {
                    _zoom: zoom, _containerElement: container,
                    _originElement: { getAttribute: () => 'translate(100, 100)' },
                    _table: new Map([[value, { x, y: 2000, width: 80, height: 40 }]])
                });
                const selection = x === 10000 ? [] : [{ getBoundingClientRect: () => assert.fail('Search must prefer layout coordinates.') }];
                assert.equal(graph.scrollToSelection(selection, value, 'instant'), true);
                assert.equal(container.scrollLeft, Math.max(0, (x + 100) * zoom - width / 2));
                assert.equal(container.scrollTop, (2000 + 100) * zoom - 300);
            }
        }
    }
});

test('search resolves catalog-backed nodes by source identity instead of a duplicate display name', () => {
    const source = {};
    const hiddenSource = {};
    const displayedValue = { name: 'repeated-name', inputs: [] };
    const wrongNode = { value: { name: 'repeated-name', inputs: [] } };
    const graph = Object.assign(Object.create(ViewGraph.prototype), {
        _table: new WeakMap([[source, { value: displayedValue }]]),
        _namedNodes: new Map([['repeated-name', wrongNode]]),
        _repeatNames: new Map(),
        _values: new Map(),
        _namedArguments: new Map()
    });
    assert.equal(graph._mapRepeatSelection({ name: 'repeated-name', inputs: [], _sourceNode: source }), displayedValue);
    assert.equal(graph._mapRepeatSelection({ name: 'repeated-name', inputs: [], _sourceNode: hiddenSource }), null);
    assert.equal(graph._mapRepeatSelection({ name: '', inputs: [], _sourceNode: source }), displayedValue);
});

test('search centers the rendered selection when layout bounds are unavailable', () => {
    const container = { clientWidth: 800, clientHeight: 600, scrollLeft: 300, scrollTop: 400,
        clientLeft: 2, clientTop: 4, scrollWidth: 1199, scrollHeight: 2000,
        getBoundingClientRect: () => ({ left: 20, top: 30 }), scrollTo(options) {
            this.options = options;
        } };
    const graph = Object.assign(Object.create(ViewGraph.prototype), {
        _containerElement: container, scrollToValue: () => false
    });
    const selection = [null, {}, { getBoundingClientRect: () => ({ width: 0, height: 0 }) },
        { getBoundingClientRect: () => ({ left: 480, right: 560, top: 430, bottom: 470, width: 80, height: 40 }) }];
    assert.equal(ViewGraph.prototype.scrollToSelection.call(graph, selection, {}, 'instant'), true);
    assert.deepEqual(container.options, { left: 398, top: 516, behavior: 'instant' });
    assert.equal(ViewGraph.prototype.scrollToSelection.call(graph, [], {}), false);
});

test('search uses the screen transform and clamps the destination inside the viewport limits', () => {
    const container = { clientWidth: 800, clientHeight: 600, scrollLeft: 300, scrollTop: 400,
        clientLeft: 2, clientTop: 4, scrollWidth: 1199, scrollHeight: 2000,
        getBoundingClientRect: () => ({ left: 20, top: 30 }), scrollTo(options) {
            this.options = options;
        } };
    const matrix = { a: 0.875, b: 0, c: 0, d: 0.875, e: 420, f: -16.5 };
    const graph = Object.assign(Object.create(ViewGraph.prototype), {
        _containerElement: container, _originElement: { getScreenCTM: () => matrix }
    });
    const bounds = { x: 300, y: 400, width: 0, height: 0 };
    assert.equal(graph._scrollToGraphBounds(bounds, 'instant'), true);
    assert.deepEqual(container.options, { left: 399, top: 399.5, behavior: 'instant' });
    matrix.d = 0;
    assert.equal(graph._scrollToGraphBounds(bounds, 'instant'), false);
});

test('search waits for sidebar layout and ignores replaced graphs and superseded clicks', async () => {
    const { View } = await import('../source/view.js');
    const frames = [];
    const centered = [];
    let sidebar = null;
    let sidebarChanged = false;
    const target = { select: () => [], activate() {
        sidebarChanged = true;
        return [];
    }, scrollToSelection(selection, value) {
        assert.equal(sidebarChanged, true);
        centered.push(value);
    } };
    const state = { _target: target, activeTarget: {}, activeSignature: null,
        _host: { window: { requestAnimationFrame: (callback) => frames.push(callback) } },
        _sidebar: { close() {}, open(content) {
            sidebar = content;
        } }, revealRepeated: async () => {}, error: (error) => assert.fail(error.message) };
    View.prototype.find.call(state);
    const navigate = (value, activate = false) => sidebar._events[activate ? 'activate' : 'select'][0](sidebar, value);
    const first = navigate('first', true);
    await Promise.resolve();
    assert.equal(centered.length, 0);
    const second = navigate('second');
    await Promise.resolve();
    frames.splice(0).forEach((callback) => callback());
    await Promise.all([first, second]);
    assert.deepEqual(centered, ['second']);
    const stale = navigate('stale');
    await Promise.resolve();
    state._target = {};
    frames.shift()();
    await stale;
    assert.deepEqual(centered, ['second']);
});

test('switching models releases the old rendered graph instead of caching it again', async () => {
    const { View } = await import('../source/view.js');
    const host = new mock.Host({ serial: true });
    const app = new View(host);
    const oldModel = { identifier: 'old' };
    const newModel = { identifier: 'new' };
    const canvas = host.document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const target = host.document.getElementById('target');
    target.appendChild(canvas);
    app.model = oldModel;
    app._target = { _renderModel: oldModel, _renderTarget: {}, _canvasElement: canvas, unregister() {} };
    app.model = newModel;
    await app.render(null, null);
    assert.deepEqual(app._renderCache, []);
    assert.equal(target.childNodes.length, 0);
});

test('navigation within one model still caches its rendered graph', async () => {
    const { View } = await import('../source/view.js');
    const host = new mock.Host({ serial: true });
    const app = new View(host);
    const model = { identifier: 'same' };
    const canvas = host.document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    host.document.getElementById('target').appendChild(canvas);
    const graph = { _renderModel: model, _renderTarget: {}, _canvasElement: canvas, unregister() {} };
    app.model = model;
    app._target = graph;
    await app.render(null, null);
    assert.equal(app._renderCache.length, 1);
    assert.equal(app._renderCache[0].viewGraph, graph);
    const older = [{ target: {} }, { target: {} }];
    app._renderCache.unshift(...older);
    app._target = graph;
    await app.render(null, null);
    assert.deepEqual(app._renderCache.slice(0, 2), older);
    assert.equal(app._renderCache.length, 3);
});

test('accelerated text measurement skips SVG only when font parity is explicitly disabled', () => {
    const service = new TextLayoutService();
    const config = { textLayoutEngine: 'pretext', textLayoutStrictParity: false };
    service._config = () => config;
    service._measurePretext = () => ({ width: 100, height: 12, y: -10 });
    let measurements = 0;
    const element = { getBBox() {
        measurements++;
        return { width: 10, height: 12, y: -10 };
    } };
    assert.equal(service.measureTextElement(element, { text: 'label' }).width, 100);
    assert.equal(measurements, 0);
    config.textLayoutStrictParity = true;
    assert.equal(service.measureTextElement(element, { text: 'label' }).engine, 'pretext-fallback-delta');
    assert.equal(measurements, 1);
    config.textLayoutStrictParity = false;
    service._measurePretext = () => {
        throw new Error('Font unavailable');
    };
    assert.equal(service.measureTextElement(element, { text: 'label' }).engine, 'pretext-fallback');
    assert.equal(measurements, 2);
});

test('a superseded layout failure cannot replace a newer model or retain obsolete sources', async () => {
    const { View } = await import('../source/view.js');
    const disposed = [];
    const model = (name) => ({ name, _source: { dispose() {
        disposed.push(name);
    } } });
    const previous = model('previous');
    const first = model('first');
    const latest = model('latest');
    let rejectFirst = null;
    const pending = new Promise((resolve, reject) => {
        rejectFirst = reject;
    });
    const state = { _model: previous, _path: [],
        async _updatePath(model) {
            this._model = model;
            if (model === first) {
                await pending;
            }
        }
    };
    const firstUpdate = View.prototype._updateTarget.call(state, first, []);
    await View.prototype._updateTarget.call(state, latest, []);
    rejectFirst(new Error('Older layout failed'));
    assert.equal(await firstUpdate, undefined);
    assert.equal(state._model, latest);
    assert.deepEqual(disposed.sort(), ['first', 'previous']);
    assert.equal(state._pendingModels.size, 0);
});

test('a completed older render cannot install its graph over a newer render', async (context) => {
    const { View } = await import('../source/view.js');
    const app = new View(new mock.Host({ serial: true }));
    const graph = { name: 'graph', nodes: [], inputs: [], outputs: [] };
    app.model = { identifier: 'model', modules: [graph] };
    let finishFirst = null;
    let startFirst = null;
    const started = new Promise((resolve) => {
        startFirst = resolve;
    });
    let calls = 0;
    app._graphFingerprint = () => assert.fail('No fingerprint without IndexedDB');
    const layout = context.mock.method(ViewGraph.prototype, 'layout', async () => {
        calls++;
        if (calls === 1) {
            startFirst();
            return new Promise((resolve) => {
                finishFirst = resolve;
            });
        }
        return '';
    });
    try {
        const older = app.render(graph, null);
        await started;
        await app.render(graph, null);
        const newestGraph = app.target;
        finishFirst('');
        assert.equal(await older, 'superseded');
        assert.equal(app.target, newestGraph);
    } finally {
        layout.mock.restore();
    }
});

test('unregistered graph refresh and retry callbacks cannot run after re-registration', (context) => {
    context.mock.timers.enable({ apis: ['setTimeout'] });
    const graph = new ViewGraph({ host: new mock.Host({ serial: true }) }, false);
    graph.enableViewportCulling();
    graph._containerElement = graph.host.document.createElement('div');
    graph._containerElement.focus = () => {};
    let bounds = { x: 0, y: 0, width: 0, height: 0 };
    graph._getViewportBounds = () => bounds;
    let updates = 0;
    graph._onViewportChange = () => updates++;
    graph.register();
    context.mock.timers.tick(0);
    graph.unregister();
    graph.register();
    bounds = { ...bounds, width: 800, height: 600 };
    context.mock.timers.tick(50);
    assert.equal(updates, 1);
    graph.unregister();
});

test('a blocked optional layout cache does not hang model rendering', { timeout: 1000 }, async (context) => {
    const original = globalThis.indexedDB;
    const request = {};
    globalThis.indexedDB = { open: () => request };
    context.after(() => {
        if (original === undefined) {
            delete globalThis.indexedDB;
        } else {
            globalThis.indexedDB = original;
        }
    });
    const { View } = await import('../source/view.js');
    const cache = new View(new mock.Host({ serial: true }))._layoutCache;
    request.onblocked();
    assert.equal(await cache.get('model'), null);
    let closed = 0;
    const database = { close: () => closed++ };
    request.onsuccess({ target: { result: database } });
    assert.equal(cache._db, database, 'The cache can become available after the blocker closes.');
    database.onversionchange();
    assert.equal(closed, 1);
    assert.equal(cache._db, null);
});

test('navigation during image export cancels the export without rebuilding the obsolete viewport', async () => {
    const { View } = await import('../source/view.js');
    let finish = null;
    let clones = 0;
    let restored = 0;
    const canvas = { parentElement: {}, cloneNode() {
        clones++;
        throw new Error('Detached canvas cannot be exported.');
    } };
    const graph = { _canvasElement: canvas, isViewportCullingEnabled: () => true, materializeAll: () => new Promise((resolve) => {
        finish = resolve;
    }), hideAllNodes() {}, markAllNeedsUpdate() {}, resetViewportVisibility() {},
    _getViewportBounds: () => ({}), _onViewportChange() {
        restored++;
    } };
    const state = { activeTarget: {}, _target: graph, _host: { document: {} }, _element: () => canvas };
    state._export = (file) => View.prototype._export.call(state, file);
    const pending = View.prototype.export.call(state, 'old.svg');
    await new Promise((resolve) => {
        setImmediate(resolve);
    });
    // eslint-disable-next-line require-atomic-updates -- Simulate navigation while export is pending.
    state._target = {};
    finish(true);
    await pending;
    assert.equal(clones, 0);
    assert.equal(restored, 0);
});

test('image exports are serialized, recover after failure and cancel queued work for an obsolete graph', async () => {
    const { View } = await import('../source/view.js');
    const started = [];
    let release = null;
    const graph = {};
    const state = { _target: graph, _export(file) {
        started.push(file);
        return new Promise((resolve) => {
            release = resolve;
        });
    } };
    const first = View.prototype.export.call(state, 'first.svg');
    const second = View.prototype.export.call(state, 'second.svg');
    await new Promise((resolve) => {
        setImmediate(resolve);
    });
    assert.deepEqual(started, ['first.svg']);
    release();
    await first;
    await new Promise((resolve) => {
        setImmediate(resolve);
    });
    assert.deepEqual(started, ['first.svg', 'second.svg']);
    const third = View.prototype.export.call(state, 'obsolete.svg');
    state._target = {};
    release();
    await Promise.all([second, third]);
    assert.deepEqual(started, ['first.svg', 'second.svg']);
    state._export = async () => {
        throw new Error('Export failed.');
    };
    await assert.rejects(View.prototype.export.call(state, 'failed.svg'), /Export failed/);
    state._export = async (file) => started.push(file);
    await View.prototype.export.call(state, 'retry.svg');
    assert.deepEqual(started, ['first.svg', 'second.svg', 'retry.svg']);
});

test('hiding a graph during image export does not reactivate its viewport', async () => {
    const { View } = await import('../source/view.js');
    let restored = 0;
    const graph = { _canvasElement: { parentElement: {} }, isViewportCullingEnabled: () => true,
        materializeAll: async () => false, hideAllNodes() {}, markAllNeedsUpdate() {}, resetViewportVisibility() {},
        _getViewportBounds: () => ({}), _onViewportChange() {
            restored++;
        } };
    const state = { activeTarget: {}, _target: graph, _host: { document: {} } };
    await View.prototype._export.call(state, 'hidden.svg');
    assert.equal(restored, 0);
});

test('PNG canvas allocation and drawing failures report an error instead of hanging export', { timeout: 1000 }, async (context) => {
    const originals = new Map(['Image', 'XMLSerializer'].map((name) => [name, globalThis[name]]));
    context.after(() => {
        for (const [name, value] of originals) {
            if (value === undefined) {
                delete globalThis[name];
            } else {
                globalThis[name] = value;
            }
        }
    });
    globalThis.Image = class {
        constructor() {
            queueMicrotask(() => this.onload());
        }
    };
    globalThis.XMLSerializer = class {
        serializeToString() {
            return '<svg/>';
        }
    };
    const { View } = await import('../source/view.js');
    const element = { setAttribute() {}, removeAttribute() {} };
    const clone = { ...element, style: { removeProperty() {} }, getElementsByTagName: () => [],
        querySelector: (selector) => selector === '#edge-paths-hit-test' ? null : element,
        getBBox: () => ({ x: 0, y: 0, width: 10, height: 10 }) };
    const canvas = { parentElement: { insertBefore() {}, removeChild() {}, appendChild() {} }, cloneNode: () => clone };
    const errors = [];
    const state = { activeTarget: {}, _target: { _canvasElement: canvas, isViewportCullingEnabled: () => false },
        error: async (error) => errors.push(error), _host: { window: { btoa: () => '' }, document: { styleSheets: [] } } };
    for (const getContext of [() => null, () => ({ scale() {}, drawImage() {
        throw new Error('Canvas draw failed.');
    } })]) {
        state._host.document.createElement = () => ({ getContext });
        // eslint-disable-next-line no-await-in-loop
        await View.prototype._export.call(state, 'graph.png');
    }
    assert.equal(errors.length, 2);
    assert.equal(errors[0].message, 'Unable to allocate a canvas for PNG export.');
    assert.equal(errors[1].message, 'Canvas draw failed.');
});

test('large selections and orthogonal routes avoid engine argument limits', () => {
    const point = { x: 10, y: 10 };
    const tiles = new TileManager(300);
    tiles.addEdge('route', Array(150000).fill(point), null, 'orthogonal');
    assert.ok(tiles.queryViewport({ x: 0, y: 0, width: 50, height: 50 }, 0).edges.has('route'));
    const item = { getBoundingClientRect: () => ({ left: 2, right: 8, top: 3, bottom: 9, width: 6, height: 6 }) };
    const graph = { scrollToValue: () => false, _scrollToClientPoint: (x, y) => [x, y] };
    assert.deepEqual(ViewGraph.prototype.scrollToSelection.call(graph, Array(150000).fill(item)), [5, 6]);
});

test('layout keys track signature bindings, graph endpoints and fast layout without reading weights', async () => {
    const { View } = await import('../source/view.js');
    const app = new View(new mock.Host({ serial: true }));
    const binding = (name) => ({ name: 'input', value: [{ name, get initializer() {
        throw new Error('Unexpected weight access');
    } }] });
    const graph = { nodes: [], inputs: [binding('x')], outputs: [] };
    app.model = { identifier: 'model', modules: [graph] };
    const signature = { name: 'signature', inputs: [binding('x')], outputs: [] };
    const original = app._layoutCacheKey(graph, signature);
    signature.inputs = [binding('y')];
    assert.notEqual(app._layoutCacheKey(graph, signature), original);
    const flat = app._layoutCacheKey(graph, null);
    graph.inputs = [binding('z')];
    assert.notEqual(app._layoutCacheKey(graph, null), flat);
    graph.inputs = [binding('x')];
    app.options.fastLayout = true;
    assert.notEqual(app._layoutCacheKey(graph, null), flat);
});

test('a stalled optional layout read expires and late data is ignored', async (context) => {
    const { View } = await import('../source/view.js');
    const cache = new View(new mock.Host({ serial: true }))._layoutCache;
    const req = {};
    await Promise.resolve();
    context.mock.timers.enable({ apis: ['setTimeout'] });
    cache._db = { transaction: () => ({ objectStore: () => ({ get: () => req }) }) };
    const read = cache.get('stalled');
    context.mock.timers.tick(100);
    req.result = { nodes: [] };
    req.onsuccess();
    assert.equal(await read, null);
});

test('cancelling a replacement restores the old graph and disposes only the new source', async () => {
    const { View } = await import('../source/view.js');
    const app = new View(new mock.Host({ serial: true }));
    const disposed = [];
    const model = (id) => ({ _source: { dispose: () => disposed.push(id) } });
    const previous = model('old');
    app.model = previous;
    app._path = [{ target: { nodes: [] } }];
    app.options.foldRepeatedBlocks = true;
    const canvas = app.host.document.createElement('svg');
    const graph = { _canvasElement: canvas, register() {}, unregister() {}, restore() {} };
    app._target = graph;
    app.render = async () => {
        app.target = null;
        return 'cancel';
    };
    app.show = () => {};
    assert.equal(await app._updateTarget(model('new'), []), undefined);
    assert.equal(app.model, previous);
    assert.equal(app.target, graph);
    assert.equal(app._element('target').lastChild, canvas);
    assert.equal(app.options.foldRepeatedBlocks, true);
    assert.deepEqual(disposed, ['new']);
});
