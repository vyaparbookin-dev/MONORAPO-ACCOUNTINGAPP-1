import axios from "axios";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { extractText } from "../../../bill-scanner/ocrExtractor.js";

const VALID_STATIONS = new Set(["MAIN_KITCHEN", "TANDOOR", "BAR_BEVERAGES", "FAST_FOOD", "DESSERTS"]);

export function detectKitchenStation(name = "", category = "") {
  const txt = `${name} ${category}`.toLowerCase();
  if (/(naan|roti|kulcha|paratha|tandoor|tikka|kabab|kebab)/.test(txt)) return "TANDOOR";
  if (/(tea|chai|coffee|shake|juice|mojito|mocktail|lassi|soda|drink|beverage|water|cola|pepsi|bar|cooler)/.test(txt)) return "BAR_BEVERAGES";
  if (/(pizza|burger|sandwich|fries|pasta|noodle|momos|roll|wrap|manchurian|chilli|chowmein|maggi|fast food|starter|snack)/.test(txt)) return "FAST_FOOD";
  if (/(gulab|jamun|ice cream|kulfi|rabdi|halwa|brownie|cake|pastry|dessert|sweet|mithai|rasmalai)/.test(txt)) return "DESSERTS";
  return "MAIN_KITCHEN";
}

export function inferIsVeg(name = "", category = "", explicitFlag = undefined) {
  if (typeof explicitFlag === "boolean") return explicitFlag;
  const txt = `${name} ${category}`.toLowerCase();
  if (/\b(chicken|mutton|fish|prawn|egg|anda|omelette|keema|fish|murgh|non[- ]?veg|meat|lamb|seekh)\b/.test(txt)) {
    return false;
  }
  return true;
}

export function normalizeExtractedMenuItem(raw = {}, idx = 0) {
  const name = String(raw.name || raw.itemName || raw.dish || "").trim();
  if (!name || name.length < 2) return null;

  const category = String(raw.category || raw.section || "Main Course").trim() || "Main Course";
  const sellingPrice = Math.max(0, Number(String(raw.sellingPrice ?? raw.price ?? raw.rate ?? 0).replace(/[^\d.]/g, "")) || 0);
  const costPrice = Math.max(0, Number(String(raw.costPrice ?? 0).replace(/[^\d.]/g, "")) || 0);
  const gstRate = raw.gstRate !== undefined && raw.gstRate !== null && !isNaN(Number(raw.gstRate))
    ? Number(raw.gstRate)
    : 5;
  const rawStation = String(raw.kitchenStation || raw.station || "").toUpperCase().trim();
  const kitchenStation = VALID_STATIONS.has(rawStation) ? rawStation : detectKitchenStation(name, category);
  const isVeg = inferIsVeg(name, category, typeof raw.isVeg === "boolean" ? raw.isVeg : undefined);
  const unit = String(raw.unit || (/(naan|roti|paratha|kulcha|burger|pizza|roll|samosa|kachori|pcs)/i.test(name) ? "pcs" : /(tea|coffee|shake|juice|drink|lassi|mojito|water)/i.test(name) ? "gls" : "plt")).trim();
  const servingType = ["dine_in", "takeaway", "delivery", "all"].includes(raw.servingType) ? raw.servingType : "all";

  return {
    tempId: `menu_${Date.now()}_${idx}`,
    name,
    category,
    description: String(raw.description || "").trim(),
    sellingPrice,
    costPrice,
    gstRate,
    unit,
    isVeg,
    kitchenStation,
    servingType,
    imageUrl: String(raw.imageUrl || raw.image || "").trim()
  };
}

/**
 * Deterministic fallback parser for OCR text extracted from printed menu images
 * when external Vision AI keys are unavailable or offline.
 */
export function parseMenuTextLines(rawText = "") {
  if (!rawText || typeof rawText !== "string") return [];
  const lines = rawText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  let currentCategory = "Main Course";
  const items = [];

  for (const line of lines) {
    // Skip pure divider/phone/GST/address lines
    if (/^(gst|tel|phone|mobile|http|www\.|thank|welcome|address|---+)/i.test(line)) continue;

    // Match trailing or paired Half/Full pricing lines: "Paneer Butter Masala 180 / 280" or "Dal Fry .... ₹140"
    const dualMatch = line.match(/^([A-Za-z\u0900-\u097F0-9\s&()'.,+-]{3,60}?)[\s.\-:|]+(?:₹|Rs\.?)?\s*(\d{2,4})\s*[\/|]\s*(?:₹|Rs\.?)?\s*(\d{2,4})\s*$/);
    if (dualMatch) {
      const baseName = dualMatch[1].replace(/[.\-:|]+$/, "").trim();
      const halfItem = normalizeExtractedMenuItem({ name: `${baseName} (Half)`, category: currentCategory, sellingPrice: Number(dualMatch[2]) }, items.length);
      if (halfItem) items.push(halfItem);
      const fullItem = normalizeExtractedMenuItem({ name: `${baseName} (Full)`, category: currentCategory, sellingPrice: Number(dualMatch[3]) }, items.length);
      if (fullItem) items.push(fullItem);
      continue;
    }

    const singleMatch = line.match(/^([A-Za-z\u0900-\u097F0-9\s&()'.,+-]{3,65}?)[\s.\-:|]+(?:₹|Rs\.?|INR)?\s*(\d{2,5})(?:\s*\/-)?\s*$/i);
    if (singleMatch) {
      const cleanName = singleMatch[1].replace(/[.\-:|]+$/, "").trim();
      const price = Number(singleMatch[2]);
      if (cleanName.length >= 2 && price > 0 && price < 50000) {
        const normalized = normalizeExtractedMenuItem({ name: cleanName, category: currentCategory, sellingPrice: price }, items.length);
        if (normalized) items.push(normalized);
        continue;
      }
    }

    // Heading line (short letters-only category heading without numbers)
    if (!/\d/.test(line) && line.length >= 3 && line.length <= 36) {
      currentCategory = line.replace(/[:\-*#]/g, "").trim() || currentCategory;
    }
  }

  return items;
}

const MENU_EXTRACTION_PROMPT = `You are an expert Indian Restaurant & Cafe Menu Digitizer Vision AI.
Carefully inspect EVERY dish, category/section, variant (e.g. Half / Full / Small / Medium / Large / Reg), price, Veg/Non-Veg status, and description in the uploaded menu card image(s).

RULES:
1. Extract EVERY readable dish accurately. If a dish has multiple sizes/rates like "Half ₹140 / Full ₹240", emit SEPARATE items:
   - "Dish Name (Half)" price 140
   - "Dish Name (Full)" price 240
2. Preserve clean dish names (English or Hinglish/Hindi as printed).
3. Group into clean menu categories (e.g., "Starters & Snacks", "Main Course", "Tandoori Breads", "Rice & Dum Biryani", "Pizza & Fast Food", "Chinese", "South Indian", "Beverages & Shakes", "Desserts & Sweets", "Thali & Combos").
4. Infer "isVeg": false if non-veg symbol (red dot) or chicken/mutton/fish/egg/prawns/meat dish, otherwise true.
5. Infer "kitchenStation": one of "MAIN_KITCHEN", "TANDOOR", "BAR_BEVERAGES", "FAST_FOOD", "DESSERTS".
6. Never invent fake items or hallucinate prices not visible on the menu (use 0 only if price is truly missing).

Return STRICT valid JSON object only:
{
  "restaurantName": "printed menu title if visible else empty string",
  "items": [
    {
      "name": "Shahi Paneer (Full)",
      "category": "Main Course",
      "sellingPrice": 240,
      "unit": "plt",
      "isVeg": true,
      "kitchenStation": "MAIN_KITCHEN",
      "gstRate": 5,
      "description": "Rich creamy tomato cashew gravy"
    }
  ]
}`;

export async function parseMenuImagesWithAI({ images = [], geminiApiKey = "", openaiApiKey = "" }) {
  const validImages = (Array.isArray(images) ? images : []).filter((img) => typeof img === "string" && img.trim().length > 20);
  if (validImages.length === 0) {
    throw new Error("कृपया कम से कम 1 मेनू कार्ड की फोटो चुनें।");
  }

  const geminiKey = (geminiApiKey || process.env.GEMINI_API_KEY || "").trim();
  const openAiKey = (openaiApiKey || process.env.OPENAI_API_KEY || "").trim();

  const allExtracted = [];
  let detectedRestaurantName = "";
  let extractionSource = "ocr-fallback";

  for (let pageIdx = 0; pageIdx < validImages.length; pageIdx++) {
    const rawUri = validImages[pageIdx];
    const dataMatch = rawUri.match(/^data:([^;]+);base64,(.+)$/);
    const mimeType = dataMatch ? dataMatch[1] : "image/jpeg";
    const pureB64 = dataMatch ? dataMatch[2] : rawUri.replace(/^data:[^,]+,/, "");
    const fullDataUri = rawUri.startsWith("data:") ? rawUri : `data:image/jpeg;base64,${pureB64}`;

    let pageItems = null;

    // 1. Gemini Vision (Primary for printed & handwritten Indian menus)
    if (geminiKey) {
      const genAI = new GoogleGenerativeAI(geminiKey);
      for (const mName of ["gemini-2.5-flash", "gemini-2.0-flash", "gemini-1.5-flash"]) {
        try {
          const model = genAI.getGenerativeModel({
            model: mName,
            generationConfig: { responseMimeType: "application/json" }
          });
          const res = await model.generateContent([
            `${MENU_EXTRACTION_PROMPT}\nMenu Page ${pageIdx + 1} of ${validImages.length}:`,
            { inlineData: { data: pureB64, mimeType } }
          ]);
          const txt = res?.response?.text();
          if (txt && txt.trim().startsWith("{")) {
            const parsed = JSON.parse(txt.trim());
            if (parsed.restaurantName && !detectedRestaurantName) detectedRestaurantName = parsed.restaurantName;
            if (Array.isArray(parsed.items)) {
              pageItems = parsed.items;
              extractionSource = `gemini-vision (${mName})`;
              break;
            }
          }
        } catch (gErr) {
          console.warn(`[MenuDigitizer] Gemini ${mName} page ${pageIdx + 1}:`, gErr.message);
        }
      }
    }

    // 2. OpenAI GPT-4o-mini Vision Fallback
    if (!pageItems && openAiKey) {
      try {
        const oaRes = await axios.post(
          "https://api.openai.com/v1/chat/completions",
          {
            model: "gpt-4o-mini",
            response_format: { type: "json_object" },
            messages: [
              { role: "system", content: "Return strictly valid JSON only." },
              {
                role: "user",
                content: [
                  { type: "text", text: `${MENU_EXTRACTION_PROMPT}\nMenu Page ${pageIdx + 1} of ${validImages.length}:` },
                  { type: "image_url", image_url: { url: fullDataUri, detail: "high" } }
                ]
              }
            ],
            max_tokens: 4000
          },
          { headers: { Authorization: `Bearer ${openAiKey}`, "Content-Type": "application/json" }, timeout: 35000 }
        );
        const content = oaRes.data?.choices?.[0]?.message?.content;
        if (content) {
          const parsed = JSON.parse(content);
          if (parsed.restaurantName && !detectedRestaurantName) detectedRestaurantName = parsed.restaurantName;
          if (Array.isArray(parsed.items)) {
            pageItems = parsed.items;
            extractionSource = "openai-gpt-4o-mini-vision";
          }
        }
      } catch (oErr) {
        console.warn(`[MenuDigitizer] OpenAI page ${pageIdx + 1}:`, oErr.message);
      }
    }

    // 3. Deterministic OCR Text Fallback
    if (!pageItems) {
      try {
        const imgBuf = Buffer.from(pureB64, "base64");
        const { text } = await extractText(imgBuf, mimeType);
        pageItems = parseMenuTextLines(text);
        if (pageItems.length > 0 && extractionSource === "ocr-fallback") {
          extractionSource = "tesseract-ocr-menu";
        }
      } catch (ocrErr) {
        console.warn(`[MenuDigitizer] OCR fallback page ${pageIdx + 1}:`, ocrErr.message);
        pageItems = [];
      }
    }

    (pageItems || []).forEach((rawIt) => {
      const normalized = normalizeExtractedMenuItem(rawIt, allExtracted.length);
      if (normalized) {
        allExtracted.push({ ...normalized, sourcePage: pageIdx + 1 });
      }
    });
  }

  // Deduplicate exact same dish names cleanly
  const deduped = [];
  const seenNames = new Set();
  for (const item of allExtracted) {
    const key = item.name.toLowerCase();
    if (!seenNames.has(key)) {
      seenNames.add(key);
      deduped.push(item);
    }
  }

  return {
    success: true,
    restaurantName: detectedRestaurantName,
    source: extractionSource,
    aiKeyMissing: !geminiKey && !openAiKey,
    totalPagesScanned: validImages.length,
    items: deduped
  };
}
