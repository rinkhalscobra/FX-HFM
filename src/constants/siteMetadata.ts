export const siteBrand = {
  name: 'HFM',
  title: 'HFM | Multi-Asset Trading Platform',
  description: 'HFM brings crypto spot, futures, selected global markets, staking, and portfolio tools into one trading workspace.',
  themeColor: '#0b1019',
  image: '/android-chrome-512x512.png',
  imageAlt: 'HFM logo',
} as const;

type PageCopy = { title: string; description: string };

const publicPages: Record<string, PageCopy> = {
  '/': { title: siteBrand.title, description: siteBrand.description },
  '/products': {
    title: 'Trading Products',
    description: 'Compare HFM crypto spot, futures, global CFDs, and staking by market access, execution, costs, and product risk.',
  },
  '/products/spot': {
    title: 'Crypto Spot Trading',
    description: 'Explore crypto spot trading with HFM. Review supported assets, market and limit orders, wallet balances, and execution considerations.',
  },
  '/products/futures': {
    title: 'Crypto Futures Trading',
    description: 'Explore HFM crypto futures with long and short positions, margin visibility, leverage settings, and position-level risk controls.',
  },
  '/products/cfds': {
    title: 'Global CFD Markets',
    description: 'Explore selected forex, commodity, index, and equity CFDs with HFM. Understand market schedules, contract terms, and leveraged trading risk.',
  },
  '/products/staking': {
    title: 'Staking',
    description: 'Review eligible HFM staking assets, available durations, allocation terms, and risks before choosing a plan for your portfolio.',
  },
  '/platform': {
    title: 'Trading Platform',
    description: 'Explore the HFM trading workspace for market research, order execution, portfolio monitoring, account activity, and risk management.',
  },
  '/markets': {
    title: 'Markets',
    description: 'Explore digital assets and selected global markets with HFM, including product coverage, trading schedules, and instrument considerations.',
  },
  '/fees': {
    title: 'Trading Fees and Costs',
    description: 'Understand HFM trading cost categories, including spreads, financing, and product-specific charges before placing a trade.',
  },
  '/learn': {
    title: 'Learning Centre',
    description: 'Build your market knowledge with HFM guides to trading basics, risk management, and order types before taking market exposure.',
  },
  '/learn/trading-basics': {
    title: 'Trading Basics',
    description: 'Learn about instruments, quoted prices, spreads, positions, profit and loss, and trading plans with the HFM trading basics guide.',
  },
  '/learn/risk-management': {
    title: 'Risk Management',
    description: 'Explore position sizing, leverage, planned loss, exit execution, and portfolio correlation in the HFM risk management guide.',
  },
  '/learn/order-types': {
    title: 'Order Types',
    description: 'Compare market, limit, stop-loss, and take-profit instructions with HFM, including price control, triggers, and execution uncertainty.',
  },
  '/security': {
    title: 'Account Security',
    description: 'Learn about HFM account safeguards, verification workflows, activity visibility, and practical steps for protecting your account.',
  },
  '/company': {
    title: 'About Us',
    description: 'Learn about HFM and its approach to multi-asset access, connected trading tools, clear account information, and portfolio visibility.',
  },
  '/support': {
    title: 'Support Centre',
    description: 'Find HFM guidance for accounts, funding, trading products, portfolios, and security, or contact support for account-specific assistance.',
  },
  '/legal/risk-disclosure': {
    title: 'Risk Disclosure',
    description: 'Read the HFM risk disclosure for digital assets, derivatives, leverage, liquidity, execution, and other market participation risks.',
  },
  '/legal/privacy': {
    title: 'Privacy Policy',
    description: 'Read how information is used to provide, secure, and improve the HFM experience, and find guidance for privacy-related questions.',
  },
  '/legal/terms': {
    title: 'Terms of Use',
    description: 'Review the HFM website terms covering public pages, account services, product conditions, and responsibilities when using the platform.',
  },
};

const workspaceTitles: Record<string, string> = {
  home: 'Dashboard', swap: 'Asset Swap', futures: 'Crypto Futures', cfd: 'CFD Trading',
  robot: 'AI Trading', wallet: 'Wallet', profile: 'Profile', staking: 'Staking',
  wheel: 'Rewards', payment_sandbox: 'Payment Sandbox', history: 'Trade History', support: 'Account Support',
};

export function getSiteMetadata(pathname: string, workspaceMode = 'home', passwordSetup = false) {
  const path = pathname.replace(/\/+$/, '') || '/';
  const publicPath = path === '/trading-fees' ? '/fees' : path;
  const publicPage = passwordSetup ? undefined : publicPages[publicPath];
  if (publicPage) return {
    title: publicPath === '/' ? siteBrand.title : `${publicPage.title} | ${siteBrand.name}`,
    description: publicPage.description,
    robots: 'index, follow',
    canonicalPath: publicPath,
  };

  let title = 'Trading Workspace';
  let description: string = siteBrand.description;
  if (passwordSetup || path === '/reset-password') {
    title = 'Set Your Password'; description = 'Set or reset the password for your HFM account.';
  } else if (path === '/forgot-password') {
    title = 'Reset Your Password'; description = 'Request a password reset link for your HFM account.';
  } else if (['/signin', '/auth', '/login'].includes(path)) {
    title = 'Sign In'; description = 'Sign in to HFM to access your trading workspace, portfolio, and account services.';
  } else if (['/signup', '/sign-up', '/register', '/auth/register'].includes(path) || path.startsWith('/signup/')) {
    title = 'Create an Account'; description = 'Create your HFM account using the registration details provided by your client service team.';
  } else if (path === '/auth/callback' || path === '/client-access') {
    title = 'Account Access'; description = 'Complete your HFM account access and authentication workflow.';
  } else if (path === '/dashboard') {
    title = workspaceTitles[workspaceMode] || 'Trading Workspace';
    description = 'Access HFM trading tools, portfolio information, account activity, and support in your personal workspace.';
  } else if (path === '/admin' || path.startsWith('/admin/')) {
    title = 'Administration'; description = 'HFM administration workspace for authorised staff.';
  } else if (path === '/crm' || path.startsWith('/crm/')) {
    title = 'Client Management'; description = 'HFM client management workspace for authorised staff.';
  }
  return { title: `${title} | ${siteBrand.name}`, description, robots: 'noindex, nofollow', canonicalPath: null };
}
