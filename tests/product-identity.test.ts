import { describe, expect, it } from "vitest";
import { PRODUCT_IDENTITY } from "@open-chatgpt-skin/product-identity";

describe("JinmoSkin product identity", () => {
  it("publishes the complete stable product identity", () => {
    expect(PRODUCT_IDENTITY).toEqual({
      productName: "JinmoSkin",
      shortName: "JinmoSkin",
      websiteUrl: "https://codexskin.jinmotech.com",
      repositoryUrl: "https://github.com/jinmo2482/JinmoSkin",
      supportUrl: "https://github.com/jinmo2482/JinmoSkin/issues",
      subtitle: "Independent themes for Codex Desktop",
      descriptionZh: "Codex Desktop 独立第三方主题与皮肤平台",
      descriptionEn:
        "An independent third-party theme and skin platform for Codex Desktop.",
      disclaimer:
        "JinmoSkin is an independent third-party project and is not affiliated with or endorsed by OpenAI.",
      upstreamProjectName: "OpenChatGPTSkin",
      upstreamRepositoryUrl: "https://github.com/u2bo/OpenChatGPTSkin",
    });
  });

  it("is immutable and safe to import without Node or DOM globals", () => {
    expect(Object.isFrozen(PRODUCT_IDENTITY)).toBe(true);
    expect(Object.values(PRODUCT_IDENTITY).every((value) => typeof value === "string"))
      .toBe(true);
  });
});
