export interface ProductIdentity {
  readonly productName: string;
  readonly shortName: string;
  readonly websiteUrl: string;
  readonly repositoryUrl: string;
  readonly supportUrl: string;
  readonly subtitle: string;
  readonly descriptionZh: string;
  readonly descriptionEn: string;
  readonly disclaimer: string;
  readonly upstreamProjectName: string;
  readonly upstreamRepositoryUrl: string;
}

export const PRODUCT_IDENTITY: Readonly<ProductIdentity> = Object.freeze({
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
