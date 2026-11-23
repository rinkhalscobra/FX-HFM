/** Each editorial photo belongs to one placement. Sources: /images/editorial/sources.json. */
const photo = (name: string, alt: string, position = "center") => ({
  src: `/images/editorial/${name}.webp`,
  srcSet: `/images/editorial/${name}-640.webp 640w, /images/editorial/${name}.webp 1440w`,
  alt,
  position,
});

export const marketingImages = {
  homeHero: photo("home-hero", "Glass office towers framing the sky in a financial district"),
  homeSpot: photo("home-spot", "Laptop and phone displaying financial market charts"),
  homeFutures: photo("home-futures", "Close-up of a candlestick chart with market indicators"),
  homeCfds: photo("home-cfds", "High-rise business district overlooking a city waterway at dusk"),
  homeStaking: photo("home-staking", "Colleagues reviewing documents and figures beside their laptops"),
  productsHero: photo("products-hero", "A quiet contemporary office interior with clean architectural lines"),
  productSpot: photo("product-spot", "A person checking a smartphone alongside a laptop"),
  productFutures: photo("product-futures", "Price movements displayed on a computer monitor"),
  productCfds: photo("product-cfds", "New York skyline and city streets in the evening light"),
  productStaking: photo("product-staking", "A market analyst using a calculator to review figures beside financial charts"),
  learnHero: photo("learn-hero", "A quiet conference room with a long table and full-height windows"),
  learnBasics: photo("learn-basics", "Two colleagues discussing information on a laptop"),
  learnRisk: photo("learn-risk", "A professional reviewing and annotating a printed document"),
  learnOrders: photo("learn-orders", "A financial line chart displayed on a laptop screen"),
  spotHero: photo("spot-hero", "A person reviewing a financial price chart on a laptop"),
  futuresHero: photo("futures-hero", "Bitcoin price chart and market indicators on a trading screen"),
  cfdsHero: photo("cfds-hero", "A business reader studying the financial pages of a newspaper"),
  stakingHero: photo("staking-hero", "An organised planning workspace with a calculator, notebook, and laptop"),
  basicsHero: photo("basics-hero", "Hands working at a laptop in a focused research workspace"),
  riskHero: photo("risk-hero", "Colleagues reviewing notes together around a meeting table"),
  ordersHero: photo("orders-hero", "A market analyst marking up a candlestick chart on a tablet"),
  platformHero: photo("platform-hero", "Desktop monitors in a bright, carefully arranged office workspace"),
  marketsHero: photo("markets-hero", "Modern glass office buildings in London's Canary Wharf business district"),
  feesHero: photo("fees-hero", "Calculator, pen, and blank paper on a clean desk"),
  securityHero: photo("security-hero", "Network infrastructure and cabling inside server cabinets"),
  companyHero: photo("company-hero", "A spacious contemporary office with shared work areas"),
  supportHero: photo("support-hero", "Two professionals having a focused conversation beside a laptop"),
  legalRisk: photo("legal-risk", "An overhead view of colleagues reviewing their work around a shared table"),
  legalPrivacy: photo("legal-privacy", "An orderly corridor with glass partitions in a modern office"),
  legalTerms: photo("legal-terms", "A meeting table and chairs in a quiet glass-walled conference room"),
} as const;

export type MarketingImageKey = keyof typeof marketingImages;
