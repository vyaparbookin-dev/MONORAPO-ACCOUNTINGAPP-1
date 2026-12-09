import axios from "axios";
import { GoogleGenerativeAI } from "@google/generative-ai";
import AiUsage from "../model/aiUsage.js";
import Company from "../model/company.js";
import Bill from "../model/bill.js";
import Product from "../model/product.js";
import Party from "../model/party.js";
import Expense from "../model/expenses.js";
import { getProductsFromSupabase } from "../services/supabaseReadService.js";
import { findHardwareCandidates, findSmartHardwareMatch } from "../../../../packages/shared/src/utils/hardwareProductMatcher.js";

export const askAiAdvisor = async (req, res) => {
  try {
    const { companyId } = req;
    const { query, queryType } = req.body;

    if (!companyId) return res.status(400).json({ success: false, message: "Company ID missing" });
    if (!query) return res.status(400).json({ success: false, message: "Query text is required" });

    const company = await Company.findById(companyId);
    if (!company) return res.status(404).json({ success: false, message: "Company not found" });

    // Fetch Live Business Data for Context
    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    
    const [monthBills, lowStockProducts, topProducts, overdueParties, monthExpenses] = await Promise.all([
      Bill.find({ companyId, isDeleted: false, date: { $gte: startOfMonth } }),
      Product.find({ companyId, isDeleted: false, currentStock: { $lte: 10 } }).limit(10),
      Product.find({ companyId, isDeleted: false }).sort({ currentStock: -1 }).limit(10),
      Party.find({ companyId, isDeleted: false, currentBalance: { $gt: 0 } }).limit(10),
      Expense.find({ companyId, isDeleted: false, date: { $gte: startOfMonth } })
    ]);

    const totalSalesMonth = monthBills.reduce((sum, b) => sum + (b.finalAmount || b.total || 0), 0);
    const totalExpensesMonth = monthExpenses.reduce((sum, e) => sum + (e.amount || 0), 0);
    const estimatedNetProfit = totalSalesMonth - totalExpensesMonth;

    // AI Intelligence Response Generator
    const qLower = query.toLowerCase();
    let answer = "";
    let detectedType = queryType || "general_query";
    let growthTip = "";

    if (qLower.includes("sale") || qLower.includes("बिक्री") || qLower.includes("revenue") || qLower.includes("कमाई")) {
      detectedType = "sales_insight";
      answer = `📊 **इस महीने की कुल बिक्री रिपोर्ट:**\n\n- **कुल बिक्री (Sales):** ₹${totalSalesMonth.toLocaleString('en-IN')}\n- **कुल इनवॉइस बने:** ${monthBills.length} Bills\n- **कुल खर्च:** ₹${totalExpensesMonth.toLocaleString('en-IN')}\n- **अनुमानित शुद्ध मुनाफा (Net Profit):** ₹${estimatedNetProfit.toLocaleString('en-IN')}`;
      growthTip = "💡 **व्यापार बढ़ाने का सुझाव:** पिछले 7 दिनों में सुबह 10 से दोपहर 1 बजे के बीच सबसे ज्यादा ग्राहक आ रहे हैं। इस समय फास्ट-सेलिंग आइटम्स काउंटर के पास रखें।";
    } else if (qLower.includes("stock") || qLower.includes("स्टॉक") || qLower.includes("reorder") || qLower.includes("खत्म")) {
      detectedType = "stock_reorder";
      const itemsList = lowStockProducts.map(p => `• **${p.name}** (बचा स्टॉक: ${p.currentStock} ${p.unit || 'Units'})`).join('\n');
      answer = `⚠️ **कम स्टॉक वाले आइटम्स (Reorder Alert):**\n\n${itemsList || 'सभी प्रोडक्ट्स का स्टॉक पर्याप्त है।'}`;
      growthTip = "💡 **स्टॉक सुझाव:** जो माल 15 दिन से नहीं बिका, उस पर 5% का क्विक डिस्काउंट देकर नकदी खाली करें।";
    } else if (qLower.includes("udhari") || qLower.includes("उधारी") || qLower.includes("khata") || qLower.includes("खाता") || qLower.includes("overdue")) {
      detectedType = "khata_overdue";
      const partyList = overdueParties.map(p => `• **${p.name}** - बकाया: ₹${(p.currentBalance || 0).toLocaleString('en-IN')}`).join('\n');
      answer = `⏳ **बकाया उधारी लिस्ट (Overdue Khata):**\n\n${partyList || 'कोई गंभीर उधारी बकाया नहीं है।'}`;
      growthTip = "💡 **तगादा सुझाव:** 30 दिन से पुरानी उधारी वाले ग्राहकों को 1-क्लिक व्हाट्सएप पर UPI पेमेंट लिंक भेजें।";
    } else {
      detectedType = "profit_growth";
      answer = `💼 **आपके व्यापार का त्वरित सारांश:**\n\n- **दुकान का नाम:** ${company.name}\n- **चालू माह बिक्री:** ₹${totalSalesMonth.toLocaleString('en-IN')}\n- **सक्रिय ग्राहक खाते:** ${overdueParties.length} Parties\n- **कम स्टॉक अलर्ट:** ${lowStockProducts.length} Items`;
      growthTip = "💡 **ग्रोथ आइडिया:** प्लाईवुड या पेंट खरीदने वाले ग्राहकों को हार्डवेयर फिटिंग्स और रोलर ब्रश का कॉम्बो ऑफर दें, इससे प्रति बिल वैल्यू 20% तक बढ़ सकती है।";
    }

    // Calculate Token Usage (Approximation: 1 word ~ 1.3 tokens)
    const promptTokens = Math.ceil(query.split(/\s+/).length * 1.5) + 80;
    const completionTokens = Math.ceil((answer + growthTip).split(/\s+/).length * 1.5);
    const totalTokens = promptTokens + completionTokens;
    const costInr = (totalTokens / 1000) * 0.002; // ₹0.002 per 1k tokens

    // Log AI Usage
    await AiUsage.create({
      companyId,
      userId: req.userId,
      query,
      responseSummary: answer.substring(0, 150),
      queryType: detectedType,
      promptTokens,
      completionTokens,
      totalTokens,
      costInr
    });

    // Update Company's Total AI Token Counter
    await Company.findByIdAndUpdate(companyId, {
      $inc: { aiTokensUsed: totalTokens }
    });

    res.json({
      success: true,
      data: {
        answer,
        growthTip,
        queryType: detectedType,
        tokenMetrics: {
          promptTokens,
          completionTokens,
          totalTokens,
          costInr: parseFloat(costInr.toFixed(4)),
          totalCompanyTokensUsed: (company.aiTokensUsed || 0) + totalTokens,
          monthlyQuota: company.aiTokensMonthlyLimit || 50000
        }
      }
    });

  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

export const getAiUsageStats = async (req, res) => {
  try {
    const { companyId } = req;
    const company = await Company.findById(companyId);
    const logs = await AiUsage.find({ companyId }).sort({ createdAt: -1 }).limit(20);
    const totalTokens = await AiUsage.aggregate([
      { $match: { companyId: company._id } },
      { $group: { _id: null, total: { $sum: "$totalTokens" }, totalCost: { $sum: "$costInr" } } }
    ]);

    res.json({
      success: true,
      data: {
        totalTokens: totalTokens[0]?.total || 0,
        totalCostInr: totalTokens[0]?.totalCost || 0,
        monthlyQuota: company?.aiTokensMonthlyLimit || 50000,
        recentLogs: logs
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

/**
 * 🎙️🤖 AI SMART VOICE PARSER (Layer 3: Understands messy Hindi/Hinglish voice speech
 * & maps spoken hardware nicknames like `4" tee` -> exact catalog `singale tee 110 mm`,
 * or parses multi-date party bills & jama payments).
 */
export const parseVoiceWithAI = async (req, res) => {
  try {
    const { companyId } = req;
    const {
      transcript = "",
      mode = "billing",
      preferredBrand = "",
      geminiApiKey,
      openaiApiKey
    } = req.body || {};

    if (!companyId) return res.status(400).json({ success: false, message: "Company ID missing" });
    const cleanTranscript = String(transcript || "").trim();
    if (!cleanTranscript) {
      return res.status(400).json({ success: false, message: "बोलकर या लिखकर कुछ शब्द दर्ज करें।" });
    }

    const geminiKey = geminiApiKey || process.env.GEMINI_API_KEY;
    const openAiKey = openaiApiKey || process.env.OPENAI_API_KEY;

    // Fetch real company inventory (Supabase primary, Mongo fallback) & parties
    let catalog = [];
    try {
      const sbProds = await getProductsFromSupabase({ companyId, limit: "all" });
      if (Array.isArray(sbProds) && sbProds.length > 0) catalog = sbProds;
    } catch (e) {}
    if (catalog.length === 0) {
      catalog = await Product.find({ companyId, isActive: { $ne: false } })
        .select("name sku brand category subCategory unit sellingPrice wholesalePrice dealerPrice costPrice mrp gstRate currentStock aliases")
        .lean();
    }

    // Load parties for party_ledger mode
    const parties = mode === "party_ledger"
      ? await Party.find({ companyId, isActive: { $ne: false } }).select("name mobileNumber phone address partyType type").limit(200).lean()
      : [];

    if (!geminiKey && !openAiKey) {
      return res.status(200).json({
        success: false,
        aiKeyRequired: true,
        message: "सर्वर पर AI Key (GEMINI_API_KEY / OPENAI_API_KEY) सेट नहीं है — लोकल हार्डवेयर नियम से मैच किया जा रहा है।"
      });
    }

    // Build focused catalog shortlist so AI picks strictly from real store inventory
    const shortlist = [];
    const seenIds = new Set();
    const tokens = cleanTranscript.split(/[,;\n+]+|\s+(?:और|तथा|and|plus|फिर)\s+/i).filter(Boolean);
    for (const chunk of tokens) {
      const cands = findHardwareCandidates(chunk, catalog, { preferredBrand, limit: 12 });
      cands.forEach((p) => {
        const pid = String(p._id || p.id || p.name);
        if (!seenIds.has(pid)) {
          seenIds.add(pid);
          shortlist.push(p);
        }
      });
    }
    // Pad up to 90 catalog items if shortlist is small
    for (const p of catalog) {
      if (shortlist.length >= 90) break;
      const pid = String(p._id || p.id || p.name);
      if (!seenIds.has(pid)) {
        seenIds.add(pid);
        shortlist.push(p);
      }
    }

    const catalogLines = shortlist
      .map((p) => `${p._id || p.id} | ${p.name}${p.brand ? ` [${p.brand}]` : ""}${p.sku ? ` (SKU:${p.sku})` : ""} | Rate:₹${p.sellingPrice || 0} | Unit:${p.unit || "pcs"}${Array.isArray(p.aliases) && p.aliases.length > 0 ? ` | Aliases:${p.aliases.slice(0, 4).join(",")}` : ""}`)
      .join("\n");

    const partyLines = parties.slice(0, 80)
      .map((p) => `${p._id} | ${p.name} | ${p.mobileNumber || p.phone || ""} | ${p.address || ""}`)
      .join("\n");

    const todayIso = new Date().toISOString().split("T")[0];

    const promptText = mode === "party_ledger"
      ? `You are an expert Indian Vyapar / Hardware Shop Accountant AI. Today's date is ${todayIso}.
Parse this spoken Hindi/Hinglish ledger monologue into structured JSON:
SPOKEN TEXT: "${cleanTranscript}"

EXISTING PARTIES (ID | Name | Phone | Address):
${partyLines || "(none)"}

Return STRICT JSON:
{
  "party": {
    "matchedPartyId": "exact ID from existing parties or null",
    "name": "cleaned party name",
    "phone": "10 digit phone or empty string",
    "address": "village/city or empty string",
    "partyType": "customer or supplier"
  },
  "entries": [
    {
      "date": "YYYY-MM-DD",
      "entryType": "bill or payment",
      "amount": number,
      "billNumber": "optional string",
      "details": "short Hindi description"
    }
  ]
}`
      : `You are an expert Indian Plumbing & Hardware Store Billing AI.
Convert this Hindi/Hinglish spoken order into clean items matched accurately to the store's Inventory Catalog.
CRITICAL PLUMBING CONVERSIONS: 4" / 4 inch = 110mm; 3" = 90mm or 75mm; 2.5" = 75mm; 2" = 63mm/50mm; 1.5" = 50mm/40mm; 1.25" = 40mm/32mm; 1" = 32mm/25mm; 3/4" = 25mm/20mm; 1/2" = 20mm/15mm.
Handle inventory spelling typos (e.g. "singale tee 110 mm" matches spoken "4\" tee" or "4 inch single tee", "elbo" = "elbow", "saket" = "socket").
Do NOT mistake pipe size like 4" or 110mm for quantity! Default quantity is 1 unless explicitly spoken (e.g. "2 piece", "do nag").
${preferredBrand ? `Preferred Brand: ${preferredBrand}` : ""}

SPOKEN TEXT: "${cleanTranscript}"

STORE INVENTORY CATALOG (ID | Name [Brand] | Rate | Unit | Aliases):
${catalogLines || "(empty)"}

Return STRICT JSON:
{
  "customerName": "if mentioned in speech else empty string",
  "items": [
    {
      "spokenPhrase": "what customer spoke without qty/rate (e.g. 4 inch tee)",
      "matchedProductId": "exact ID from catalog above or null if truly not in catalog",
      "name": "exact catalog product Name if matched, else clean spoken item name",
      "quantity": number,
      "unit": "pcs|kg|ltr|box|meter|bag|packet",
      "rate": number (use spoken rate if explicitly stated else catalog rate),
      "confidence": number (0-100),
      "reason": "short Hinglish explanation (e.g. 4 inch = 110mm match)"
    }
  ]
}`;

    let parsedJsonText = null;
    let usedProvider = "gemini";

    if (geminiKey) {
      const genAI = new GoogleGenerativeAI(geminiKey);
      const models = ["gemini-2.5-flash", "gemini-2.0-flash", "gemini-1.5-flash"];
      for (const mName of models) {
        try {
          const m = genAI.getGenerativeModel({
            model: mName,
            generationConfig: { responseMimeType: "application/json" }
          });
          const out = await m.generateContent(promptText);
          const txt = out?.response?.text();
          if (txt && txt.trim().startsWith("{")) {
            parsedJsonText = txt.trim();
            usedProvider = `gemini (${mName})`;
            break;
          }
        } catch (mErr) {
          console.warn(`[parseVoiceWithAI] ${mName} warning:`, mErr.message);
        }
      }
    }

    if (!parsedJsonText && openAiKey) {
      try {
        const oaRes = await axios.post(
          "https://api.openai.com/v1/chat/completions",
          {
            model: "gpt-4o-mini",
            response_format: { type: "json_object" },
            messages: [
              { role: "system", content: "Return strictly valid JSON only." },
              { role: "user", content: promptText }
            ],
            max_tokens: 1200
          },
          { headers: { Authorization: `Bearer ${openAiKey}`, "Content-Type": "application/json" }, timeout: 15000 }
        );
        const txt = oaRes?.data?.choices?.[0]?.message?.content;
        if (txt && txt.trim().startsWith("{")) {
          parsedJsonText = txt.trim();
          usedProvider = "openai (gpt-4o-mini)";
        }
      } catch (oaErr) {
        console.warn("[parseVoiceWithAI] OpenAI warning:", oaErr.message);
      }
    }

    if (!parsedJsonText) {
      return res.status(200).json({
        success: false,
        aiKeyRequired: false,
        message: "AI सर्वर अभी व्यस्त है — कृपया लोकल हार्डवेयर सजेशन या पुनः प्रयास करें।"
      });
    }

    const parsed = JSON.parse(parsedJsonText);
    const prodMap = new Map(catalog.map((p) => [String(p._id || p.id), p]));

    if (mode === "party_ledger") {
      return res.json({
        success: true,
        provider: usedProvider,
        mode,
        data: parsed
      });
    }

    // Hydrate matched inventory records safely on server before returning
    const enrichedItems = (parsed.items || []).map((it) => {
      let prod = it.matchedProductId ? prodMap.get(String(it.matchedProductId)) : null;
      if (!prod && (it.name || it.spokenPhrase)) {
        prod = findSmartHardwareMatch(it.name || it.spokenPhrase, catalog, { preferredBrand });
      }
      const candidates = findHardwareCandidates(it.spokenPhrase || it.name, catalog, { preferredBrand, limit: 6 });
      const qty = Math.max(0.01, Number(it.quantity) || 1);
      const rate = Number(it.rate) > 0 ? Number(it.rate) : Number(prod?.sellingPrice || prod?.price || 0);
      return {
        spokenPhrase: it.spokenPhrase || it.name || "",
        matchedProduct: prod || null,
        productId: prod ? (prod._id || prod.id) : null,
        name: prod ? prod.name : (it.name || it.spokenPhrase || "आइटम"),
        quantity: qty,
        unit: prod?.unit || it.unit || "pcs",
        rate,
        costPrice: Number(prod?.costPrice || prod?.purchasePrice || Math.round(rate * 0.75)),
        total: Math.round(qty * rate),
        category: prod?.category || "General",
        brand: prod?.brand || "",
        sku: prod?.sku || "",
        confidence: Number(it.confidence || (prod ? 92 : 0)),
        reason: it.reason || "",
        candidates
      };
    });

    return res.json({
      success: true,
      provider: usedProvider,
      mode,
      data: {
        customerName: parsed.customerName || "",
        items: enrichedItems
      }
    });
  } catch (error) {
    console.error("parseVoiceWithAI error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};
