//+------------------------------------------------------------------+
//| Auralis Auto-Trader                                              |
//| Places Auralis AI signals on this MetaTrader 5 account.          |
//|                                                                  |
//| Setup                                                            |
//|  1. Tools > Options > Expert Advisors: tick "Allow WebRequest    |
//|     for listed URL" and add the Auralis address below.           |
//|  2. Attach this EA to any one chart (e.g. EURUSD, H1).           |
//|  3. Paste your EA key from Dashboard > Auto-trade.               |
//|  4. Turn on Algo Trading in the toolbar.                         |
//|                                                                  |
//| New signals reach it within a few seconds (it asks Auralis       |
//| every 2 seconds whether anything changed). Your settings (pairs, |
//| size, limits) are chosen on the website. Trades carry magic      |
//| number InpMagic and a comment starting "AUR ".                   |
//| One key works on one MT5 account: the first one that uses it.    |
//| To move to another account, make a new key on the website.       |
//| Trading involves risk of loss. Test on a demo account first.     |
//+------------------------------------------------------------------+
#property copyright "Auralis AI"
#property link      "https://auralis.thetradinghouracademy.live"
#property version   "1.01"

#include <Trade\Trade.mqh>

input string InpKey    = "";                                           // Your EA key (starts with aur_)
input string InpServer = "https://auralis.thetradinghouracademy.live"; // Auralis address
input string InpSuffix = "";                                           // Symbol suffix, only if auto-detect fails (e.g. m)
input long   InpMagic  = 770077;                                       // Magic number for Auralis trades

#define EA_VERSION "1.01"

CTrade trade;

// settings from the server
bool   gTrading      = false;
string gReason       = "";
string gLatest       = EA_VERSION;
int    gPoll         = 30;
int    gFast         = 2;      // seconds between pulse checks; 0 = off
string gPulse        = "";     // last pulse stamp seen
bool   gLocked       = false;  // this key belongs to another MT5 account
string gSizing       = "risk";
double gRiskPct      = 0.5;
double gLots         = 0.01;
int    gMaxOpen      = 3;
double gMaxDailyLoss = 3.0;
string gEntry        = "pending";
double gMaxSlip      = 5.0;
bool   gBreakeven    = false;
string gStatus       = "Starting";
datetime gLastOk     = 0;

//+------------------------------------------------------------------+
int OnInit()
  {
   if(StringFind(InpKey, "aur_") != 0)
     {
      Alert("Auralis: paste your EA key (it starts with aur_) in the EA's Inputs.");
      return(INIT_PARAMETERS_INCORRECT);
     }
   trade.SetExpertMagicNumber(InpMagic);
   trade.SetDeviationInPoints(30);
   trade.SetTypeFillingBySymbol(_Symbol);
   EventSetTimer(1);
   Sync();
   return(INIT_SUCCEEDED);
  }

void OnDeinit(const int reason)
  {
   EventKillTimer();
   Comment("");
  }

datetime gNextSync = 0;
datetime gNextPulse = 0;
void OnTimer()
  {
   if(TimeLocal() >= gNextSync)
      Sync();
   else
      if(gFast > 0 && !gLocked && TimeLocal() >= gNextPulse)
         Pulse();
   if(gBreakeven)
      ManageBreakeven();
  }

//+------------------------------------------------------------------+
//| Pulse: a tiny cached check; a change means sync now              |
//+------------------------------------------------------------------+
void Pulse()
  {
   gNextPulse = TimeLocal() + gFast;
   string url = InpServer + "/api/v2/autotrade/ea/pulse";
   char data[], result[];
   string resultHeaders;
   ResetLastError();
   int status = WebRequest("GET", url, "Accept: text/plain\r\n", 3000, data, result, resultHeaders);
   if(status != 200)
      return; // the regular sync still runs every gPoll seconds
   string v = CharArrayToString(result, 0, WHOLE_ARRAY, CP_UTF8);
   StringTrimLeft(v);
   StringTrimRight(v);
   if(StringFind(v, "t=") != 0)
      return;
   v = StringSubstr(v, 2);
   if(gPulse == "")
     {
      gPulse = v;
      return;
     }
   if(v != gPulse)
     {
      gPulse = v;
      Sync();
     }
  }

void OnTick() {}

//+------------------------------------------------------------------+
//| HTTP                                                             |
//+------------------------------------------------------------------+
int Http(const string path, const string body, string &reply)
  {
   string url = InpServer + "/api/v2/autotrade/ea/" + path;
   string headers = "Content-Type: application/json\r\nAccept: text/plain\r\nAuthorization: Bearer " + InpKey + "\r\n";
   char data[], result[];
   string resultHeaders;
   int n = StringToCharArray(body, data, 0, StringLen(body), CP_UTF8);
   ArrayResize(data, n);
   ResetLastError();
   int status = WebRequest("POST", url, headers, 10000, data, result, resultHeaders);
   if(status == -1)
     {
      int err = GetLastError();
      if(err == 4014)
         gStatus = "Allow WebRequest: Tools > Options > Expert Advisors, add " + InpServer;
      else
         gStatus = "Can't reach Auralis (error " + IntegerToString(err) + "). Retrying.";
      reply = "";
      return(-1);
     }
   reply = CharArrayToString(result, 0, WHOLE_ARRAY, CP_UTF8);
   return(status);
  }

string Esc(string s)
  {
   StringReplace(s, "\\", "/");
   StringReplace(s, "\"", "'");
   StringReplace(s, "\n", " ");
   StringReplace(s, "\r", " ");
   return(s);
  }

string Num(double v, int digits) { return(DoubleToString(v, digits)); }

void Report(const string id, const string status, const string reason, ulong ticket, double lots, double price, bool hasProfit, double profit)
  {
   string b = "{\"signalId\":\"" + id + "\",\"status\":\"" + status + "\"";
   if(reason != "")
      b += ",\"reason\":\"" + Esc(StringSubstr(reason, 0, 280)) + "\"";
   if(ticket > 0)
      b += ",\"ticket\":\"" + IntegerToString((long)ticket) + "\"";
   if(lots > 0)
      b += ",\"lots\":" + Num(lots, 2);
   if(price > 0)
      b += ",\"price\":" + Num(price, 8);
   if(hasProfit)
      b += ",\"profit\":" + Num(profit, 2);
   b += ",\"login\":\"" + IntegerToString(AccountInfoInteger(ACCOUNT_LOGIN)) + "\",\"server\":\"" + Esc(AccountInfoString(ACCOUNT_SERVER)) + "\"}";
   string reply;
   Http("report", b, reply);
   Print("Auralis: ", status, " ", StringSubstr(id, 0, 8), " ", reason);
  }

//+------------------------------------------------------------------+
//| Sync: report the account, read settings and work to do           |
//+------------------------------------------------------------------+
void Sync()
  {
   gNextSync = TimeLocal() + gPoll;
   string type = "real";
   long mode = AccountInfoInteger(ACCOUNT_TRADE_MODE);
   if(mode == ACCOUNT_TRADE_MODE_DEMO)
      type = "demo";
   else
      if(mode == ACCOUNT_TRADE_MODE_CONTEST)
         type = "contest";
   string body = "{\"version\":\"" + EA_VERSION + "\",\"account\":{"
                 + "\"login\":\"" + IntegerToString(AccountInfoInteger(ACCOUNT_LOGIN)) + "\","
                 + "\"server\":\"" + Esc(AccountInfoString(ACCOUNT_SERVER)) + "\","
                 + "\"broker\":\"" + Esc(AccountInfoString(ACCOUNT_COMPANY)) + "\","
                 + "\"type\":\"" + type + "\","
                 + "\"currency\":\"" + Esc(AccountInfoString(ACCOUNT_CURRENCY)) + "\","
                 + "\"balance\":" + Num(AccountInfoDouble(ACCOUNT_BALANCE), 2) + ","
                 + "\"equity\":" + Num(AccountInfoDouble(ACCOUNT_EQUITY), 2) + "}}";
   string reply;
   int status = Http("sync", body, reply);
   if(status == 401)
     {
      gStatus = "Key not accepted. Copy a new key from Dashboard > Auto-trade.";
      gTrading = false;
     }
   else
      if(status == 409)
        {
         // the key is locked to another MT5 account: stop, and check again only every 5 minutes
         gLocked = true;
         gTrading = false;
         gNextSync = TimeLocal() + 300;
         gStatus = "This key is already used by MT5 account " + Field(reply, "lockedLogin") + " (" + Field(reply, "lockedServer")
                   + "). Each account needs its own key: connect this one on the website, or make a new key there to move it here.";
        }
      else
      if(status == 429)
         gStatus = "Too many requests. Waiting.";
      else
         if(status == 200)
           {
            gLastOk = TimeLocal();
            gLocked = false;
            Apply(reply);
           }
         else
            if(status > 0)
               gStatus = "Auralis answered " + IntegerToString(status) + ". Retrying.";
   Show();
  }

// value of "key=..." in a reply, or ""
string Field(const string reply, const string key)
  {
   string lines[];
   int n = StringSplit(reply, '\n', lines);
   for(int i = 0; i < n; i++)
      if(StringFind(lines[i], key + "=") == 0)
         return(StringSubstr(lines[i], StringLen(key) + 1));
   return("");
  }

void Apply(const string reply)
  {
   string lines[];
   int n = StringSplit(reply, '\n', lines);
   string sigs[], closes[], works[];
   for(int i = 0; i < n; i++)
     {
      int eq = StringFind(lines[i], "=");
      if(eq < 1)
         continue;
      string k = StringSubstr(lines[i], 0, eq);
      string v = StringSubstr(lines[i], eq + 1);
      if(k == "trading")
         gTrading = (v == "1");
      else if(k == "reason")
         gReason = v;
      else if(k == "latest")
         gLatest = v;
      else if(k == "poll")
         gPoll = (int)MathMax(10, StringToInteger(v));
      else if(k == "fast")
         gFast = (int)MathMax(0, MathMin(60, StringToInteger(v)));
      else if(k == "pulse")
        {
         if(gPulse == "")
            gPulse = v;
        }
      else if(k == "sizing")
         gSizing = v;
      else if(k == "riskPct")
         gRiskPct = StringToDouble(v);
      else if(k == "lots")
         gLots = StringToDouble(v);
      else if(k == "maxOpen")
         gMaxOpen = (int)StringToInteger(v);
      else if(k == "maxDailyLossPct")
         gMaxDailyLoss = StringToDouble(v);
      else if(k == "entry")
         gEntry = v;
      else if(k == "maxSlippagePips")
         gMaxSlip = StringToDouble(v);
      else if(k == "breakeven")
         gBreakeven = (v == "1");
      else if(k == "sig")
         Push(sigs, v);
      else if(k == "close")
         Push(closes, v);
      else if(k == "work")
         Push(works, v);
     }
   gStatus = gTrading ? "Connected. Waiting for signals." : ReasonText(gReason);

   // close first, then reconcile, then open new trades
   for(int i = 0; i < ArraySize(closes); i++)
      CloseSignal(closes[i]);
   for(int i = 0; i < ArraySize(works); i++)
      Reconcile(works[i]);
   for(int i = 0; i < ArraySize(sigs); i++)
      Execute(sigs[i]);
  }

void Push(string &arr[], const string v)
  {
   int n = ArraySize(arr);
   ArrayResize(arr, n + 1);
   arr[n] = v;
  }

string ReasonText(const string r)
  {
   if(r == "premium_required")
      return("Paused: Auto-trading needs an active Premium plan.");
   if(r == "paused_by_auralis")
      return("Paused by Auralis. Open trades are left as they are.");
   if(r == "switched_off")
      return("Switched off on the website (Dashboard > Auto-trade).");
   if(r == "no_account")
      return("Log in to your trading account in MetaTrader (File > Login to Trade Account).");
   return("Not trading: " + r);
  }

void Show()
  {
   string s = "Auralis Auto-Trader " + EA_VERSION + "\n" + gStatus;
   if(gLatest != EA_VERSION)
      s += "\nA new version (" + gLatest + ") is available on the Auto-trade page.";
   if(!TerminalInfoInteger(TERMINAL_TRADE_ALLOWED) || !MQLInfoInteger(MQL_TRADE_ALLOWED))
      s += "\nAlgo Trading is off: turn it on in the toolbar, or no trades can be placed.";
   if(gLastOk > 0)
      s += "\nLast check: " + TimeToString(gLastOk, TIME_SECONDS);
   Comment(s);
  }

//+------------------------------------------------------------------+
//| Symbols and prices                                               |
//+------------------------------------------------------------------+
string ResolveSymbol(const string base)
  {
   if(InpSuffix != "" && SymbolSelect(base + InpSuffix, true))
      return(base + InpSuffix);
   if(SymbolSelect(base, true))
      return(base);
   int total = SymbolsTotal(false);
   for(int i = 0; i < total; i++)
     {
      string name = SymbolName(i, false);
      if(StringFind(name, base) == 0 && StringLen(name) <= StringLen(base) + 6)
        {
         if(SymbolSelect(name, true))
            return(name);
        }
     }
   return("");
  }

double PipSize(const string sym)
  {
   int digits = (int)SymbolInfoInteger(sym, SYMBOL_DIGITS);
   double point = SymbolInfoDouble(sym, SYMBOL_POINT);
   return((digits == 3 || digits == 5) ? point * 10 : point);
  }

string Tag(const string id) { return("AUR " + StringSubstr(id, 0, 23)); }

bool IsOurs(const string comment, const string tag) { return(StringFind(comment, tag) == 0); }

//+------------------------------------------------------------------+
//| Limits                                                           |
//+------------------------------------------------------------------+
int OpenCount()
  {
   int n = 0;
   for(int i = PositionsTotal() - 1; i >= 0; i--)
      if(PositionGetTicket(i) > 0 && PositionGetInteger(POSITION_MAGIC) == InpMagic)
         n++;
   for(int i = OrdersTotal() - 1; i >= 0; i--)
      if(OrderGetTicket(i) > 0 && OrderGetInteger(ORDER_MAGIC) == InpMagic)
         n++;
   return(n);
  }

bool Exists(const string tag)
  {
   for(int i = PositionsTotal() - 1; i >= 0; i--)
      if(PositionGetTicket(i) > 0 && PositionGetInteger(POSITION_MAGIC) == InpMagic && IsOurs(PositionGetString(POSITION_COMMENT), tag))
         return(true);
   for(int i = OrdersTotal() - 1; i >= 0; i--)
      if(OrderGetTicket(i) > 0 && OrderGetInteger(ORDER_MAGIC) == InpMagic && IsOurs(OrderGetString(ORDER_COMMENT), tag))
         return(true);
   if(HistorySelect(TimeCurrent() - 7 * 86400, TimeCurrent() + 86400))
      for(int i = HistoryOrdersTotal() - 1; i >= 0; i--)
        {
         ulong t = HistoryOrderGetTicket(i);
         if(t > 0 && HistoryOrderGetInteger(t, ORDER_MAGIC) == InpMagic && IsOurs(HistoryOrderGetString(t, ORDER_COMMENT), tag))
            return(true);
        }
   return(false);
  }

// Today's Auralis result (closed today plus open now), in account currency
double TodayResult()
  {
   MqlDateTime d;
   TimeToStruct(TimeCurrent(), d);
   d.hour = 0;
   d.min = 0;
   d.sec = 0;
   datetime start = StructToTime(d);
   double r = 0;
   if(HistorySelect(start, TimeCurrent() + 60))
      for(int i = HistoryDealsTotal() - 1; i >= 0; i--)
        {
         ulong t = HistoryDealGetTicket(i);
         if(t > 0 && HistoryDealGetInteger(t, DEAL_MAGIC) == InpMagic)
            r += HistoryDealGetDouble(t, DEAL_PROFIT) + HistoryDealGetDouble(t, DEAL_SWAP) + HistoryDealGetDouble(t, DEAL_COMMISSION);
        }
   for(int i = PositionsTotal() - 1; i >= 0; i--)
      if(PositionGetTicket(i) > 0 && PositionGetInteger(POSITION_MAGIC) == InpMagic)
         r += PositionGetDouble(POSITION_PROFIT) + PositionGetDouble(POSITION_SWAP);
   return(r);
  }

double NormalizeLots(const string sym, double lots)
  {
   double step = SymbolInfoDouble(sym, SYMBOL_VOLUME_STEP);
   double maxv = SymbolInfoDouble(sym, SYMBOL_VOLUME_MAX);
   if(step <= 0)
      step = 0.01;
   lots = MathFloor(lots / step + 1e-9) * step;
   if(lots > maxv)
      lots = maxv;
   return(NormalizeDouble(lots, 2));
  }

//+------------------------------------------------------------------+
//| New signal: sig=id|symbol|direction|entry|sl|tp|expires          |
//+------------------------------------------------------------------+
void Execute(const string line)
  {
   string f[];
   if(StringSplit(line, '|', f) < 7)
      return;
   string id = f[0], dir = f[2];
   double entry = StringToDouble(f[3]), sl = StringToDouble(f[4]), tp = StringToDouble(f[5]);
   datetime expiresUtc = (datetime)StringToInteger(f[6]);
   string tag = Tag(id);
   bool buy = (dir == "BUY");

   if(!TerminalInfoInteger(TERMINAL_TRADE_ALLOWED) || !MQLInfoInteger(MQL_TRADE_ALLOWED))
     {
      Report(id, "failed", "Algo Trading was off in MetaTrader", 0, 0, 0, false, 0);
      return;
     }
   if(Exists(tag))
      return; // already placed by an earlier run
   string sym = ResolveSymbol(f[1]);
   if(sym == "")
     {
      Report(id, "skipped", f[1] + " not found at this broker. Set the symbol suffix in the EA inputs.", 0, 0, 0, false, 0);
      return;
     }
   if(OpenCount() >= gMaxOpen)
     {
      Report(id, "skipped", "Already " + IntegerToString(gMaxOpen) + " Auralis trades open (your limit)", 0, 0, 0, false, 0);
      return;
     }
   double balance = AccountInfoDouble(ACCOUNT_BALANCE);
   double today = TodayResult();
   if(today < 0 && -today >= (balance - today) * gMaxDailyLoss / 100.0)
     {
      Report(id, "skipped", "Daily loss limit reached (" + Num(gMaxDailyLoss, 1) + "%)", 0, 0, 0, false, 0);
      return;
     }

   MqlTick tick;
   if(!SymbolInfoTick(sym, tick) || tick.bid <= 0)
     {
      Report(id, "failed", "No price for " + sym, 0, 0, 0, false, 0);
      return;
     }
   int digits = (int)SymbolInfoInteger(sym, SYMBOL_DIGITS);
   entry = NormalizeDouble(entry, digits);
   sl = NormalizeDouble(sl, digits);
   tp = NormalizeDouble(tp, digits);
   double market = buy ? tick.ask : tick.bid;
   if((buy && (tick.bid <= sl || tick.ask >= tp)) || (!buy && (tick.ask >= sl || tick.bid <= tp)))
     {
      Report(id, "skipped", "Price is already past the stop loss or take profit", 0, 0, 0, false, 0);
      return;
     }
   double pip = PipSize(sym);
   double away = MathAbs(market - entry) / pip;
   bool atMarket = away <= gMaxSlip;
   if(!atMarket && gEntry == "market")
     {
      Report(id, "skipped", "Price is " + Num(away, 1) + " pips from the entry (your limit is " + Num(gMaxSlip, 1) + ")", 0, 0, 0, false, 0);
      return;
     }

   // size
   double lots = gLots;
   double priceForRisk = atMarket ? market : entry;
   if(gSizing == "risk")
     {
      double pl = 0;
      if(!OrderCalcProfit(buy ? ORDER_TYPE_BUY : ORDER_TYPE_SELL, sym, 1.0, priceForRisk, sl, pl) || pl >= 0)
        {
         Report(id, "failed", "Could not work out the risk per lot", 0, 0, 0, false, 0);
         return;
        }
      lots = (balance * gRiskPct / 100.0) / (-pl);
     }
   lots = NormalizeLots(sym, lots);
   double minv = SymbolInfoDouble(sym, SYMBOL_VOLUME_MIN);
   if(lots < minv)
     {
      Report(id, "skipped", "Risk of " + Num(gRiskPct, 2) + "% is below the broker's minimum lot (" + Num(minv, 2) + ")", 0, 0, 0, false, 0);
      return;
     }

   trade.SetTypeFillingBySymbol(sym);
   bool ok;
   if(atMarket)
     {
      ok = buy ? trade.Buy(lots, sym, 0, sl, tp, tag) : trade.Sell(lots, sym, 0, sl, tp, tag);
      if(ok && (trade.ResultRetcode() == TRADE_RETCODE_DONE || trade.ResultRetcode() == TRADE_RETCODE_PLACED))
         Report(id, "filled", "", trade.ResultOrder(), trade.ResultVolume() > 0 ? trade.ResultVolume() : lots, trade.ResultPrice(), false, 0);
      else
         Report(id, "failed", "Broker: " + trade.ResultRetcodeDescription(), 0, 0, 0, false, 0);
      return;
     }

   // pending order at the entry, expiring with the signal (broker time) where the broker allows it
   ENUM_ORDER_TYPE_TIME timeType = ORDER_TIME_GTC;
   datetime expiry = 0;
   int modes = (int)SymbolInfoInteger(sym, SYMBOL_EXPIRATION_MODE);
   if((modes & SYMBOL_EXPIRATION_SPECIFIED) != 0)
     {
      timeType = ORDER_TIME_SPECIFIED;
      expiry = expiresUtc + (TimeTradeServer() - TimeGMT());
     }
   if(buy)
      ok = entry < tick.ask ? trade.BuyLimit(lots, entry, sym, sl, tp, timeType, expiry, tag)
           : trade.BuyStop(lots, entry, sym, sl, tp, timeType, expiry, tag);
   else
      ok = entry > tick.bid ? trade.SellLimit(lots, entry, sym, sl, tp, timeType, expiry, tag)
           : trade.SellStop(lots, entry, sym, sl, tp, timeType, expiry, tag);
   if(ok && (trade.ResultRetcode() == TRADE_RETCODE_DONE || trade.ResultRetcode() == TRADE_RETCODE_PLACED))
      Report(id, "placed", "Pending order at " + Num(entry, digits), trade.ResultOrder(), lots, entry, false, 0);
   else
      Report(id, "failed", "Broker: " + trade.ResultRetcodeDescription(), 0, 0, 0, false, 0);
  }

//+------------------------------------------------------------------+
//| Close a signal's trade or delete its pending order               |
//+------------------------------------------------------------------+
void CloseSignal(const string id)
  {
   string tag = Tag(id);
   for(int i = OrdersTotal() - 1; i >= 0; i--)
     {
      ulong t = OrderGetTicket(i);
      if(t > 0 && OrderGetInteger(ORDER_MAGIC) == InpMagic && IsOurs(OrderGetString(ORDER_COMMENT), tag))
         if(trade.OrderDelete(t))
            Report(id, "cancelled", "Signal ended; pending order deleted", t, 0, 0, false, 0);
     }
   for(int i = PositionsTotal() - 1; i >= 0; i--)
     {
      ulong t = PositionGetTicket(i);
      if(t > 0 && PositionGetInteger(POSITION_MAGIC) == InpMagic && IsOurs(PositionGetString(POSITION_COMMENT), tag))
         trade.PositionClose(t); // the profit is reported by Reconcile on the next check
     }
  }

//+------------------------------------------------------------------+
//| work=id|placed or filled|time: report fills and closes           |
//+------------------------------------------------------------------+
void Reconcile(const string line)
  {
   string f[];
   if(StringSplit(line, '|', f) < 3)
      return;
   string id = f[0], status = f[1];
   string tag = Tag(id);

   // still a pending order?
   for(int i = OrdersTotal() - 1; i >= 0; i--)
      if(OrderGetTicket(i) > 0 && OrderGetInteger(ORDER_MAGIC) == InpMagic && IsOurs(OrderGetString(ORDER_COMMENT), tag))
         return;
   // an open position?
   for(int i = PositionsTotal() - 1; i >= 0; i--)
     {
      ulong t = PositionGetTicket(i);
      if(t > 0 && PositionGetInteger(POSITION_MAGIC) == InpMagic && IsOurs(PositionGetString(POSITION_COMMENT), tag))
        {
         if(status == "placed")
            Report(id, "filled", "", t, PositionGetDouble(POSITION_VOLUME), PositionGetDouble(POSITION_PRICE_OPEN), false, 0);
         return;
        }
     }
   // gone: find the order in history
   datetime from = (datetime)StringToInteger(f[2]) - 2 * 86400;
   if(!HistorySelect(from, TimeCurrent() + 86400))
      return;
   long positionId = 0;
   bool found = false;
   bool filled = false;
   for(int i = HistoryOrdersTotal() - 1; i >= 0; i--)
     {
      ulong t = HistoryOrderGetTicket(i);
      if(t > 0 && HistoryOrderGetInteger(t, ORDER_MAGIC) == InpMagic && IsOurs(HistoryOrderGetString(t, ORDER_COMMENT), tag))
        {
         found = true;
         long state = HistoryOrderGetInteger(t, ORDER_STATE);
         if(state == ORDER_STATE_FILLED || state == ORDER_STATE_PARTIAL)
           {
            filled = true;
            positionId = HistoryOrderGetInteger(t, ORDER_POSITION_ID);
           }
        }
     }
   if(!found)
      return; // history not loaded yet, try again next time
   if(!filled)
     {
      Report(id, "cancelled", "Pending order expired or was deleted", 0, 0, 0, false, 0);
      return;
     }
   if(positionId == 0 || !HistorySelectByPosition(positionId))
      return;
   double profit = 0, lots = 0, open = 0;
   bool closed = false;
   for(int i = 0; i < HistoryDealsTotal(); i++)
     {
      ulong d = HistoryDealGetTicket(i);
      if(d == 0)
         continue;
      long e = HistoryDealGetInteger(d, DEAL_ENTRY);
      profit += HistoryDealGetDouble(d, DEAL_PROFIT) + HistoryDealGetDouble(d, DEAL_SWAP) + HistoryDealGetDouble(d, DEAL_COMMISSION);
      if(e == DEAL_ENTRY_IN)
        {
         lots += HistoryDealGetDouble(d, DEAL_VOLUME);
         open = HistoryDealGetDouble(d, DEAL_PRICE);
        }
      if(e == DEAL_ENTRY_OUT || e == DEAL_ENTRY_OUT_BY)
         closed = true;
     }
   if(!closed)
      return;
   if(status == "placed")
      Report(id, "filled", "", (ulong)positionId, lots, open, false, 0);
   Report(id, "closed", "", (ulong)positionId, lots, 0, true, profit);
  }

//+------------------------------------------------------------------+
//| Breakeven: stop loss to entry once halfway to the take profit    |
//+------------------------------------------------------------------+
void ManageBreakeven()
  {
   for(int i = PositionsTotal() - 1; i >= 0; i--)
     {
      ulong t = PositionGetTicket(i);
      if(t == 0 || PositionGetInteger(POSITION_MAGIC) != InpMagic)
         continue;
      string sym = PositionGetString(POSITION_SYMBOL);
      double open = PositionGetDouble(POSITION_PRICE_OPEN);
      double sl = PositionGetDouble(POSITION_SL);
      double tp = PositionGetDouble(POSITION_TP);
      if(tp <= 0)
         continue;
      bool buy = PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY;
      double now = buy ? SymbolInfoDouble(sym, SYMBOL_BID) : SymbolInfoDouble(sym, SYMBOL_ASK);
      bool halfway = buy ? (now - open) >= (tp - open) / 2.0 : (open - now) >= (open - tp) / 2.0;
      bool notYet = buy ? sl < open : (sl == 0 || sl > open);
      if(halfway && notYet)
         trade.PositionModify(t, NormalizeDouble(open, (int)SymbolInfoInteger(sym, SYMBOL_DIGITS)), tp);
     }
  }
//+------------------------------------------------------------------+
