const assert = require("node:assert/strict");
const { test } = require("node:test");
const { act } = require("react-test-renderer");
const { makeHarness, plain, ref } = require("./helpers/loader.cjs");

const project = (id, displayName) => ({
  ref: ref("project", "host-a", id), hostId: "host-a", displayName, rootPath: `/${id}`, iconRevision: null,
});
const [api, web] = [project("api", "Api"), project("web", "Web")];
const workspace = (name, owner, indicator = "done", extra = {}) => ({
  ref: ref("workspace", "host-a", name), hostId: "host-a", id: name, name, title: name,
  project: owner?.ref ?? null, projectDisplayName: owner?.displayName ?? null,
  status: indicator, indicator, indicatorLabel: null, statusEnteredAt: null, pinnedAt: null, labels: [],
  background: false, branch: null, createdAt: "2026-01-01T10:00:00Z", lastPromptAt: null, parentAgent: null,
  archivingAt: null, diffStat: null, ...extra,
});
const agent = (id, owner, extra = {}) => ({
  ref: ref("agent", "host-a", id), hostId: "host-a", id, workspace: owner.ref, workspaceId: owner.id, parentAgent: null,
  status: "idle", background: false, createdAt: "2026-01-01T10:00:00Z", title: id, requiresAttention: false, ...extra,
});

const VIEWPORT = 600;
const FAR = 2000;
const NEAR = 100;

/**
 * Mounts the sidebar with `rows` giving each row's top by workspace or agent name; a row not named
 * there sits in view. The rows are measured as the app does, against a viewport VIEWPORT high.
 */
function mount(t, { rows = {}, ...options }) {
  const harness = makeHarness({
    locale: "en",
    projects: [api, web],
    // A row is the View around a workspace's button, or around an agent's row.
    rowTop: (element) => {
      const child = [].concat(element.props.children ?? [])[0]?.props;
      const name = child?.accessibilityLabel?.replace(/^Open /, "") ?? child?.reference?.id ?? child?.agent?.id;
      return rows[name] ?? NEAR;
    },
    ...options,
  });
  const renderer = harness.mount();
  t.after(() => harness.unmount());
  const viewport = renderer.root.find((node) => node.type === "View" && node.props.onLayout && node.props.style?.flex === 1);
  act(() => viewport.props.onLayout({ nativeEvent: { layout: { height: VIEWPORT } } }));
  const jump = () => renderer.root.findByProps({ accessibilityRole: "button", accessibilityLabel: "Jump to current" });
  const open = (name) => renderer.root.findAllByProps({ accessibilityRole: "button", accessibilityLabel: `Open ${name}` });
  return {
    harness,
    renderer,
    jump,
    open,
    async press() {
      await act(async () => jump().props.onPress());
      // The rows that were folded mount when the press is over, and are measured a frame later.
      await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
    },
  };
}

const saved = (harness) => harness.savedLayouts.map((keys) => [...keys].sort());
const SCROLL_MARGIN = 8;
/** Where the viewport scrolls to when a row of 28 at FAR is brought in at its bottom edge. */
const BELOW_VIEW = FAR + 28 - VIEWPORT + SCROLL_MARGIN;

test("By project: unfolds only the group and project around the workspace, then scrolls to its row", async (t) => {
  const [one, two] = [workspace("one", api), workspace("two", web)];
  const { harness, jump, open, press } = mount(t, {
    rows: { one: FAR },
    workspaces: [one, two],
    groups: [{ id: "g1", name: "Work", projects: [api.ref.key] }, { id: "g2", name: "Play", projects: [web.ref.key] }],
    collapsed: ["g:g1", `p:${api.ref.key}`, "g:g2", `p:${web.ref.key}`],
    activeWorkspace: one.ref,
  });
  assert.equal(jump().props.accessibilityState.disabled, false);
  assert.equal(open("one").length, 0);
  await press();
  assert.deepEqual(saved(harness), [["g:g2", `p:${web.ref.key}`].sort()], "the other folds stay");
  assert.equal(open("one").length, 1, "the row is mounted");
  assert.equal(open("two").length, 0);
  assert.deepEqual(plain(harness.scrollCalls), [{ y: BELOW_VIEW, animated: false }]);
});

test("By project: a row in view neither unfolds nor scrolls", async (t) => {
  const one = workspace("one", api);
  const { harness, press } = mount(t, {
    workspaces: [one],
    groups: [{ id: "g1", name: "Work", projects: [api.ref.key] }],
    collapsed: ["g:other"],
    activeWorkspace: one.ref,
  });
  await press();
  assert.deepEqual(harness.savedLayouts, []);
  assert.deepEqual(harness.scrollCalls, []);
});

test("By project: a row that is open but out of view only scrolls", async (t) => {
  const one = workspace("one", api);
  const { harness, press } = mount(t, { rows: { one: FAR }, workspaces: [one], activeWorkspace: one.ref });
  await press();
  assert.deepEqual(harness.savedLayouts, []);
  assert.deepEqual(plain(harness.scrollCalls), [{ y: BELOW_VIEW, animated: false }]);
});

test("By project: a sub-project unfolds with the project above it", async (t) => {
  const child = project("api-sdk", "Api SDK");
  const one = workspace("one", child);
  const { harness, open, press } = mount(t, {
    rows: { one: FAR },
    projects: [api, child],
    parents: { [child.ref.key]: api.ref.key },
    workspaces: [one],
    collapsed: [`p:${api.ref.key}`, `p:${child.ref.key}`, "u", "g:other"],
    activeWorkspace: one.ref,
  });
  await press();
  assert.deepEqual(saved(harness), [["g:other"]]);
  assert.equal(open("one").length, 1);
  assert.equal(harness.scrollCalls.length, 1);
});

test("By project: the open workspace stays shown in a short list, with Show more left alone", async (t) => {
  const many = ["a", "b", "c", "d", "e"].map((name) => workspace(name, api));
  const last = many[4];
  const { harness, open, press, renderer } = mount(t, {
    rows: { e: FAR },
    workspaces: many,
    appearance: { workspaceLimit: "2" },
    activeWorkspace: last.ref,
  });
  assert.equal(open("c").length, 0, "the list is cut short");
  assert.equal(open("e").length, 1, "but the open workspace is in it");
  const more = () => renderer.root.findAll((node) => /^Show \d+ more/.test(node.props.accessibilityLabel ?? ""));
  const before = more().length;
  assert.ok(before > 0);
  await press();
  assert.deepEqual(harness.savedLayouts, []);
  assert.equal(open("c").length, 0, "nothing else opened");
  assert.equal(more().length, before);
  assert.equal(harness.scrollCalls.length, 1);
});

test("By project: a workspace with related agents is found too", async (t) => {
  const [one, two] = [workspace("one", api), workspace("two", web)];
  const parent = agent("parent", one);
  const { harness, open, press } = mount(t, {
    rows: { one: FAR },
    workspaces: [one, two],
    agents: [parent, agent("child", two, { parentAgent: parent.ref })],
    collapsed: [`p:${api.ref.key}`],
    activeWorkspace: one.ref,
  });
  await press();
  assert.deepEqual(harness.savedLayouts, [[]]);
  assert.equal(open("one").length, 1);
  assert.equal(harness.scrollCalls.length, 1);
});

test("Pinned: scrolls to the row there and leaves the folds alone", async (t) => {
  const [one, two] = [workspace("one", api, "done", { pinnedAt: "2026-01-02T10:00:00Z" }), workspace("two", api)];
  const { harness, jump, press } = mount(t, {
    rows: { one: FAR },
    workspaces: [one, two],
    collapsed: [`p:${api.ref.key}`],
    activeWorkspace: one.ref,
  });
  assert.equal(jump().props.accessibilityState.disabled, false);
  await press();
  assert.deepEqual(harness.savedLayouts, []);
  assert.equal(harness.scrollCalls.length, 1);
});

test("By status: unfolds the section and the project around the workspace", async (t) => {
  const [one, two] = [workspace("one", api, "done"), workspace("two", web, "running")];
  const { harness, open, press } = mount(t, {
    rows: { one: FAR },
    mode: "status",
    workspaces: [one, two],
    collapsed: ["s:done", `p:${api.ref.key}`, "s:running", `p:${web.ref.key}`],
    activeWorkspace: one.ref,
  });
  assert.equal(open("one").length, 0);
  await press();
  assert.deepEqual(saved(harness), [["s:running", `p:${web.ref.key}`].sort()]);
  assert.equal(open("one").length, 1);
  assert.deepEqual(plain(harness.scrollCalls), [{ y: BELOW_VIEW, animated: false }]);
});

test("By status: a workspace without a project needs only its section open", async (t) => {
  const loose = workspace("loose", null, "waiting");
  const { harness, open, press } = mount(t, {
    rows: { loose: FAR },
    mode: "status",
    workspaces: [loose],
    collapsed: ["s:waiting", "s:done"],
    activeWorkspace: loose.ref,
  });
  await press();
  assert.deepEqual(saved(harness), [["s:done"]]);
  assert.equal(open("loose").length, 1);
});

test("By relation: goes to the open agent's row", async (t) => {
  const [one, two] = [workspace("one", api), workspace("two", web)];
  const [first, second, other] = [agent("first", one), agent("second", one), agent("other", two)];
  const { harness, jump, press } = mount(t, {
    rows: { second: FAR },
    mode: "relation",
    workspaces: [one, two],
    agents: [first, second, other],
    activeWorkspace: one.ref,
    activeAgent: second.ref,
  });
  assert.equal(jump().props.accessibilityState.disabled, false);
  await press();
  assert.deepEqual(harness.savedLayouts, []);
  assert.equal(harness.scrollCalls.length, 1);
  assert.equal(harness.scrollCalls[0].y, BELOW_VIEW);
});

// The first row of the open workspace is the one at NEAR: any other pick would scroll to FAR.
const firstRowCases = {
  // By name Alpha comes first. By relation lists the newest agent first.
  "Zulu is newer": [
    { name: "Alpha", created: "2026-01-01T10:00:00Z" },
    { name: "Zulu", created: "2026-01-03T10:00:00Z" },
    { name: "Alpha", created: "Zulu", lastPrompt: "Zulu", manual: "Zulu" },
  ],
  "Alpha is newer": [
    { name: "Zulu", created: "2026-01-01T10:00:00Z" },
    { name: "Alpha", created: "2026-01-03T10:00:00Z" },
    { name: "Alpha", created: "Alpha", lastPrompt: "Alpha", manual: "Alpha" },
  ],
};
for (const [label, [first, second, expected]] of Object.entries(firstRowCases)) {
  for (const sort of ["name", "created", "lastPrompt", "manual"]) {
    test(`By relation: with no open agent, goes to the first row of the open workspace (${label}, sorted by ${sort})`, async (t) => {
      const [one, two] = [workspace("one", api), workspace("two", web)];
      const agents = [first, second].map(({ name, created }) => agent(name, one, { createdAt: created }));
      const shown = expected[sort];
      const { harness, jump, renderer, press } = mount(t, {
        rows: { Alpha: FAR, Zulu: FAR, [shown]: NEAR },
        mode: "relation",
        appearance: { workspaceSort: sort },
        workspaces: [one, two],
        agents: [...agents, agent("other", two)],
        activeWorkspace: one.ref,
      });
      const labels = renderer.root
        .findAll((node) => node.type === "Pressable" && /^Open (Alpha|Zulu)$/.test(node.props.accessibilityLabel ?? ""))
        .map((node) => node.props.accessibilityLabel.slice("Open ".length));
      assert.equal(labels[0], shown, "the list shows it first");
      assert.equal(jump().props.accessibilityState.disabled, false);
      await press();
      assert.deepEqual(harness.scrollCalls, [], "it is in view");
    });
  }
}

test("By relation: the first row of the open workspace follows the tree, under its parent", async (t) => {
  const [one, two] = [workspace("one", api), workspace("two", web)];
  const parent = agent("Zed", two);
  // Alpha is the older agent, but it hangs under Zed, below Beta, which By name comes first.
  const { harness, press } = mount(t, {
    rows: { Alpha: FAR, Beta: NEAR },
    mode: "relation",
    appearance: { workspaceSort: "name" },
    workspaces: [one, two],
    agents: [
      agent("Alpha", one, { createdAt: "2026-01-01T10:00:00Z", parentAgent: parent.ref }),
      agent("Beta", one, { createdAt: "2026-01-02T10:00:00Z" }),
      parent,
    ],
    activeWorkspace: one.ref,
  });
  await press();
  assert.deepEqual(harness.scrollCalls, []);
});

test("By relation: an open agent of another workspace is not a target", async (t) => {
  const [one, two] = [workspace("one", api), workspace("two", web)];
  const other = agent("other", two);
  const alone = mount(t, { mode: "relation", workspaces: [one, two], agents: [other], activeWorkspace: one.ref, activeAgent: other.ref });
  assert.equal(alone.jump().props.accessibilityState.disabled, true);
  await alone.press();
  assert.deepEqual(alone.harness.scrollCalls, []);

  const { harness, jump, press } = mount(t, {
    rows: { first: FAR, other: NEAR },
    mode: "relation",
    workspaces: [one, two],
    agents: [agent("first", one), other],
    activeWorkspace: one.ref,
    activeAgent: other.ref,
  });
  assert.equal(jump().props.accessibilityState.disabled, false);
  await press();
  assert.deepEqual(plain(harness.scrollCalls), [{ y: BELOW_VIEW, animated: false }], "it went to its own row");
});

test("By relation: without an agent in the open workspace the button is disabled", async (t) => {
  const [one, two] = [workspace("one", api), workspace("two", web)];
  const { harness, jump, press } = mount(t, {
    mode: "relation",
    workspaces: [one, two],
    agents: [agent("other", two)],
    activeWorkspace: one.ref,
  });
  assert.equal(jump().props.accessibilityState.disabled, true);
  await press();
  assert.deepEqual(harness.scrollCalls, []);
});

test("the button stays, disabled, when there is nothing to find", async (t) => {
  const cases = {
    "no open workspace": { workspaces: [workspace("one", api)], activeWorkspace: null },
    "archived": { workspaces: [workspace("one", api, "done", { archivingAt: "2026-01-02T10:00:00Z" })] },
    "background and hidden": { workspaces: [workspace("one", api, "done", { background: true })], appearance: { showBackground: false } },
    "project still loading": { workspaces: [workspace("one", api)], projects: [web] },
    "not among the workspaces": { workspaces: [workspace("two", api)] },
  };
  for (const [name, options] of Object.entries(cases)) {
    for (const mode of ["project", "status", "relation"]) {
      const { harness, jump, press } = mount(t, {
        mode,
        activeWorkspace: workspace("one", api).ref,
        agents: [],
        ...options,
        rows: { one: FAR },
      });
      assert.equal(jump().props.accessibilityState.disabled, true, `${name}, ${mode}`);
      await press();
      assert.deepEqual([harness.savedLayouts, harness.scrollCalls], [[], []], `${name}, ${mode}`);
    }
  }
});

test("a background workspace is found while background workspaces are shown", async (t) => {
  const one = workspace("one", api, "done", { background: true });
  const { harness, jump, press } = mount(t, {
    rows: { one: FAR },
    workspaces: [one],
    appearance: { showBackground: true },
    activeWorkspace: one.ref,
  });
  assert.equal(jump().props.accessibilityState.disabled, false);
  await press();
  assert.equal(harness.scrollCalls.length, 1);
});

test("the button is in the toolbar in every view", (t) => {
  const one = workspace("one", api);
  for (const mode of ["project", "status", "relation"]) {
    const { jump } = mount(t, { mode, workspaces: [one], agents: [agent("a", one)], activeWorkspace: one.ref });
    assert.ok(jump(), mode);
  }
});

test("By status: a workspace pinned while its old row is held can be found, with both rows or after", async (t) => {
  for (const renameFirst of [false, true]) {
    const loose = workspace("target", null, "waiting");
    const sidebar = mount(t, {
      rows: { target: FAR },
      mode: "status",
      workspaces: [loose, workspace("one", api)],
      activeWorkspace: loose.ref,
    });
    const { harness, renderer } = sidebar;
    const press = (label) =>
      act(async () => renderer.root.findByProps({ accessibilityRole: "button", accessibilityLabel: label }).props.onPress());
    act(() => {
      for (const row of renderer.root.findAll((node) => node.type === "Pressable" && node.props.dataSet?.pgNav === "")) {
        row.props.onHoverIn?.();
      }
    });
    // The menu keeps the status sections as they are while the workspace moves to Pinned.
    await press("Actions for Api");
    await act(async () => {
      loose.pinnedAt = "2026-01-02T10:00:00Z";
      harness.rerender();
    });
    assert.equal(sidebar.open("target").length, 2, "the held section and Pinned both show it");
    if (renameFirst) {
      await press("Rename");
      await act(async () => renderer.root.findByType("TextInput").props.onSubmitEditing());
      await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
      assert.equal(sidebar.open("target").length, 1, "the held section is gone");
    }
    assert.equal(sidebar.jump().props.accessibilityState.disabled, false);
    await sidebar.press();
    assert.deepEqual(plain(harness.scrollCalls), [{ y: BELOW_VIEW, animated: false }], `after renaming: ${renameFirst}`);
  }
});

test("a row that goes does not take the key of a row that has replaced it", async (t) => {
  const React = require("react");
  const { create } = require("react-test-renderer");
  const { createLoader } = require("./helpers/loader.cjs");
  const { useRelationshipRail } = createLoader()("client/relationship-rail.tsx");
  const scrolls = [];
  const node = (top) => ({ measureLayout: (_to, onSuccess) => onSuccess(0, top, 280, 28) });
  let rail;
  function Probe() {
    const content = React.useRef(null);
    const scroll = React.useRef(null);
    rail = useRelationshipRail([], content, scroll);
    return React.createElement("ScrollView", { ref: scroll }, React.createElement("View", { ref: content }));
  }
  let renderer;
  act(() => {
    renderer = create(React.createElement(Probe), {
      createNodeMock: (element) => (element.type === "ScrollView" ? { scrollTo: (to) => scrolls.push(to.y) } : {}),
    });
  });
  t.after(() => act(() => renderer.unmount()));
  const reveal = async () => {
    await act(async () => rail.revealAgent("k", { wasCollapsed: true }));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    return scrolls.splice(0);
  };
  const [held, replacement] = [node(100), node(2000)];
  act(() => {
    rail.register("k", held);
    rail.register("k", replacement);
    rail.register("k", null, held);
  });
  assert.deepEqual(await reveal(), [2000 - SCROLL_MARGIN], "the replacement is still found");
  act(() => rail.register("k", null, replacement));
  assert.deepEqual(await reveal(), [], "released by its own owner");
  act(() => {
    rail.register("k", replacement);
    rail.register("k", null);
  });
  assert.deepEqual(await reveal(), [], "a release without an owner still clears the key");
});
