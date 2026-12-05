/** Educational tips, ported verbatim from the Apps Script generator (generateTradingTip). */
export interface Tip {
  title: string;
  insight: string;
  keyPoints: string[];
}

export const TIPS: Tip[] = [
  {
    "title": "Master the Art of Trend Following",
    "insight": "The trend is your friend until it ends. Learn to identify strong trends using multiple timeframe analysis. Look for higher highs and higher lows in uptrends, or lower highs and lower lows in downtrends. Enter trades in the direction of the prevailing trend for higher probability setups.",
    "keyPoints": [
      "Use 4H and Daily charts to identify primary trend direction",
      "Enter on pullbacks to key support/resistance levels",
      "Confirm trend strength with moving averages (50 EMA, 200 EMA)",
      "Wait for price to respect trendlines before entering",
      "Set stop losses beyond recent swing points"
    ]
  },
  {
    "title": "Understanding Support & Resistance Zones",
    "insight": "Support and resistance zones are price levels where the market has historically shown strong reactions. These zones act as psychological barriers where buyers and sellers battle for control. Mastering these zones is crucial for timing entries and exits.",
    "keyPoints": [
      "Mark major horizontal levels where price reversed multiple times",
      "Look for confluence with round numbers (1.1000, 1.2000, etc.)",
      "Stronger zones have more touches and longer consolidation periods",
      "When support breaks, it often becomes resistance (and vice versa)",
      "Enter near support in uptrends, near resistance in downtrends"
    ]
  },
  {
    "title": "Risk Management: The Foundation of Success",
    "insight": "Successful trading is not about winning every trade - it is about managing risk so that winning trades outweigh losing ones. Never risk more than 1-2% of your account on a single trade. Position sizing and stop losses are non-negotiable rules.",
    "keyPoints": [
      "Never risk more than 1-2% of your capital per trade",
      "Use a risk:reward ratio of at least 1:2 on every setup",
      "Calculate position size based on stop loss distance",
      "Accept losses as part of trading - protect your capital first",
      "Keep a trading journal to track performance and improve"
    ]
  },
  {
    "title": "Price Action: Reading Market Psychology",
    "insight": "Price action is the purest form of market analysis. Candlestick patterns, chart patterns, and market structure tell you everything you need to know about supply and demand dynamics. Learn to read what the market is telling you.",
    "keyPoints": [
      "Study candlestick patterns: pin bars, engulfing, inside bars",
      "Identify chart patterns: double tops/bottoms, head & shoulders",
      "Look for breakouts from consolidation ranges",
      "Strong momentum candles signal conviction in market direction",
      "Wait for confirmation before entering breakout trades"
    ]
  },
  {
    "title": "Multi-Timeframe Analysis for Confirmation",
    "insight": "Professional traders always check multiple timeframes before entering a trade. The higher timeframe shows the bigger picture and trend direction, while lower timeframes help with precise entry timing. Align your trades with the larger trend.",
    "keyPoints": [
      "Check Daily chart for overall trend and key levels",
      "Use 4H chart to identify swing points and setups",
      "Enter on 1H or 15min chart for optimal timing",
      "Ensure lower timeframe signals align with higher timeframe trend",
      "Higher timeframe support/resistance levels are more significant"
    ]
  },
  {
    "title": "Trading Psychology: Control Your Emotions",
    "insight": "The biggest challenge in trading is not the market - it is yourself. Fear and greed drive most trading mistakes. Successful traders have a plan and stick to it regardless of emotions. Discipline separates winners from losers.",
    "keyPoints": [
      "Follow your trading plan without deviation",
      "Accept that losses are part of the business",
      "Never revenge trade after a loss",
      "Take breaks after 2-3 consecutive losses",
      "Focus on process and execution, not just profits"
    ]
  },
  {
    "title": "The Power of Confluence Trading",
    "insight": "Confluence occurs when multiple technical factors align at the same price level, significantly increasing the probability of a successful trade. The more confluence factors present, the stronger the setup becomes.",
    "keyPoints": [
      "Look for 3+ confluence factors before entering",
      "Combine: trend direction + support/resistance + candlestick pattern",
      "Add Fibonacci retracements for additional confluence",
      "Check if major moving averages align with your level",
      "News events near technical levels create powerful setups"
    ]
  },
  {
    "title": "Session-Based Trading Strategy",
    "insight": "Forex markets have distinct sessions (Asian, London, New York) with different characteristics. London and New York overlap creates the highest volatility and best opportunities. Understanding session dynamics helps time your trades.",
    "keyPoints": [
      "London session (8am-5pm GMT): Highest liquidity and volatility",
      "New York session (1pm-10pm GMT): Strong moves, especially at open",
      "Asian session: Lower volatility, range-bound trading",
      "Trade major pairs during their respective active sessions",
      "Avoid trading during low-volume periods (late NY, Asian close)"
    ]
  }
];
