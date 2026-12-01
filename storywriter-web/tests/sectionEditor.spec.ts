import { beforeEach, describe, expect, it, vi } from "vitest";
import { mount } from "@vue/test-utils";

const mocks = vi.hoisted(() => ({
  runAiAction: vi.fn(async () => ({ text: "Improved" })),
  toastsError: vi.fn(),
}));

vi.mock("../stores/llm", () => ({
  useLlmStore: () => ({ available: true }),
}));

vi.mock("../stores/media", () => ({
  useMediaStore: () => ({
    getMediaBySlug: () => null,
    fetchMediaObjectUrl: async () => "",
    releaseMediaObjectUrl: () => undefined,
  }),
}));

vi.mock("../stores/properties", () => ({
  usePropertiesStore: () => ({
    sectionTypeProperty: null,
    getSectionTypes: () => [],
    fetchSectionValues: async () => undefined,
  }),
}));

vi.mock("../stores/saveStatus", () => ({
  useSaveStatusStore: () => ({
    status: "idle",
    isDirty: false,
    lastSavedAt: null,
    markUnsaved: () => undefined,
    markSaved: () => undefined,
    markIdle: () => undefined,
  }),
}));

vi.mock("../stores/sections", () => ({
  useSectionsStore: () => ({
    runAiAction: mocks.runAiAction,
    setLiveContent: () => undefined,
    analyzeSection: async () => ({ text: "" }),
    fetchByBook: async () => undefined,
  }),
}));

vi.mock("../stores/toasts", () => ({
  useToastsStore: () => ({ error: mocks.toastsError }),
}));

import SectionEditor from "../components/SectionEditor.vue";

const SECTION = {
  id: "s1",
  bookId: "b1",
  type: "text",
  title: "T",
  content: "Hello brave new world",
  analysis: "",
  caption: "",
  mediaId: null,
};

function mountEditor() {
  return mount(SectionEditor, {
    props: {
      section: { ...SECTION },
      children: [],
      getChildren: () => () => [],
    },
    global: {
      directives: { "media-images": {} },
      stubs: { SectionReorder: true },
    },
  });
}

function findButton(wrapper: ReturnType<typeof mountEditor>, label: string) {
  const button = wrapper
    .findAll("button")
    .find((b) => b.text().includes(label));
  if (!button) throw new Error(`button "${label}" not found`);
  return button;
}

describe("SectionEditor — Improve keeps the selection across tabs", () => {
  beforeEach(() => {
    mocks.runAiAction.mockClear();
    mocks.toastsError.mockClear();
  });

  it("applies an Edit-tab selection to Improve run from the Preview tab", async () => {
    const wrapper = mountEditor();
    const textarea = wrapper.find("textarea");
    expect(textarea.exists()).toBe(true);
    await textarea.setValue("Hello brave new world");
    (textarea.element as HTMLTextAreaElement).setSelectionRange(0, 5);

    await findButton(wrapper, "Preview").trigger("click");

    await findButton(wrapper, "Improve").trigger("click");

    expect(mocks.runAiAction).toHaveBeenCalledWith("s1", "improve", "Hello");
  });

  it("refuses Improve off the Edit tab with no recoverable selection", async () => {
    const wrapper = mountEditor();

    await findButton(wrapper, "Preview").trigger("click");

    await findButton(wrapper, "Improve").trigger("click");

    expect(mocks.runAiAction).not.toHaveBeenCalled();
    expect(mocks.toastsError).toHaveBeenCalled();
  });
});
