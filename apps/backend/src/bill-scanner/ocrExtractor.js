import fs from "fs";
import path from "path";
import { createWorker } from "tesseract.js";

/**
 * Helper to parse Indian date formats (e.g. "16 Oct 26", "15-Oct-2026", "14/10/2026", "2026-10-14")
 */
export function parseIndianDate(str) {
  if (!str) return "";
  const months = {
    jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06",
    jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12"
  };
  const namedMatch = str.match(/\b([0-3]?\d)[\s\-\/\.](jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[\s\-\/\.](20\d{2}|\d{2})\b/i);
  if (namedMatch) {
    const day = namedMatch[1].padStart(2, "0");
    const m = months[namedMatch[2].toLowerCase().slice(0, 3)];
    let yr = namedMatch[3];
    if (yr.length === 2) yr = "20" + yr;
    return `${yr}-${m}-${day}`;
  }
  const numMatch = str.match(/\b([0-3]?\d)[\/\-\.]([0-1]?\d)[\/\-\.](20\d{2}|\d{2})\b/);
  if (numMatch) {
    const day = numMatch[1].padStart(2, "0");
    const m = numMatch[2].padStart(2, "0");
    let yr = numMatch[3];
    if (yr.length === 2) yr = "20" + yr;
    return `${yr}-${m}-${day}`;
  }
  return "";
}

/**
 * 1. TEXT EXTRACTION — For COMPUTER-GENERATED (printed) bills & PDF invoices
 * Handles image files (.png, .jpg, .jpeg) and PDF documents.
 */
export async function extractText(filePathOrBuffer, mimeType = "image/png") {
  // If a file path string was provided
  if (typeof filePathOrBuffer === "string") {
    const ext = path.extname(filePathOrBuffer).toLowerCase();

    if (ext === ".pdf") {
      try {
        const { PDFParse } = await import("pdf-parse");
        const buffer = fs.readFileSync(filePathOrBuffer);
        const parser = new PDFParse(new Uint8Array(buffer));
        await parser.load();
        const textObj = await parser.getText();
        if (textObj?.text && textObj.text.trim().length > 15) {
          return { text: textObj.text, method: "pdf-text" };
        }
      } catch (pdfErr) {
        console.warn("[OCR] Direct PDF extraction note:", pdfErr.message);
      }
    }

    // Fallback or Image: OCR with Tesseract
    const worker = await createWorker("eng");
    const { data } = await worker.recognize(filePathOrBuffer);
    await worker.terminate();
    return { text: data.text, method: "ocr-tesseract" };
  }

  // If a buffer was provided
  if (Buffer.isBuffer(filePathOrBuffer)) {
    if (mimeType === "application/pdf") {
      try {
        const { PDFParse } = await import("pdf-parse");
        const parser = new PDFParse(new Uint8Array(filePathOrBuffer));
        await parser.load();
        const textObj = await parser.getText();
        if (textObj?.text && textObj.text.trim().length > 15) {
          return { text: textObj.text, method: "pdf-text" };
        }
      } catch (pdfErr) {
        console.warn("[OCR] Direct Buffer PDF extraction note:", pdfErr.message);
      }
    }

    const worker = await createWorker("eng");
    const { data } = await worker.recognize(filePathOrBuffer);
    await worker.terminate();
    return { text: data.text, method: "ocr-tesseract" };
  }

  throw new Error("Unsupported input format for text extraction");
}

/**
 * 2. PARSE BILL METADATA (GSTINs, Invoice No, Date, Bank, Freight, Taxes, Party Names)
 */
export function parseBillMetadata(rawText) {
  if (!rawText || typeof rawText !== "string") return {};

  const lines = rawText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const meta = {
    partyName: "",
    sellerName: "",
    buyerName: "",
    sellerGst: "",
    buyerGst: "",
    gstin: "",
    billDate: "",
    invoiceNumber: "",
    challanNo: "",
    biltyNo: "",
    vehicleNo: "",
    roundOff: 0,
    cgst: 0,
    sgst: 0,
    igst: 0,
    totalTax: 0,
    totalAmount: 0,
    bankDetails: {
      accountNo: "",
      ifsc: "",
      upiId: "",
      bankName: ""
    },
    additionalCharges: [], // e.g. [{ name: 'लोकल भाड़ा / Cartage (Freight)', amount: 60 }]
  };

  // 1. Both GSTINs (Seller GSTIN vs Buyer GSTIN)
  const gstRegex = /\b\d{2}[A-Z]{5}\d{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}\b/gi;
  const gstMatches = [...rawText.matchAll(gstRegex)].map(m => m[0].toUpperCase());
  const uniqueGsts = [...new Set(gstMatches)];
  if (uniqueGsts.length > 0) {
    meta.sellerGst = uniqueGsts[0];
    meta.gstin = uniqueGsts[0];
    if (uniqueGsts.length > 1) {
      meta.buyerGst = uniqueGsts[1];
    }
  }

  // 2. Invoice / Bill Number (Multiline Tally / BizAnalyst aware + standard)
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/invoice\s*no\.?/i.test(l)) {
      for (let j = i; j <= Math.min(i + 3, lines.length - 1); j++) {
        const invLine = lines[j];
        const m = invLine.match(/([A-Z0-9\/\-]{3,25})\s+Dated/i);
        if (m) {
          meta.invoiceNumber = m[1].trim();
          if (lines[j + 1]) {
            const d = parseIndianDate(lines[j + 1]);
            if (d) meta.billDate = d;
          }
          break;
        }
      }
    }
  }

  if (!meta.invoiceNumber) {
    const invMatch = rawText.match(/\b(?:inv(?:oice)?|bill|memo|voucher)[\s\.\#\:\-]*([A-Za-z0-9\/\-]+)\b/i);
    if (invMatch && invMatch[1] && invMatch[1].length >= 2 && !/^(no|num|number|date|dated|this|e-invoice)$/i.test(invMatch[1])) {
      meta.invoiceNumber = invMatch[1].trim();
    }
  }

  // 3. Bill Date
  if (!meta.billDate) {
    const dateMatch = rawText.match(/\b(?:date|dt|दिनांक|dated)[\s\.\:\-]*([0-3]?\d[\/\-\.][0-1]?\d[\/\-\.](?:20)?\d{2,4})\b/i);
    if (dateMatch && dateMatch[1]) {
      meta.billDate = parseIndianDate(dateMatch[1]);
    } else {
      meta.billDate = parseIndianDate(rawText);
    }
  }

  // 4. Challan No / Bilty No (LR/GR) / Transport / Vehicle No
  const challanMatch = rawText.match(/\b(?:challan|dc|delivery\s*note|dispatch)[\s\.\#\:\-]*([A-Za-z0-9\/\-]+)\b/i);
  if (challanMatch && challanMatch[1] && !/^(no|date|mode|terms|mode\/terms)$/i.test(challanMatch[1])) {
    meta.challanNo = challanMatch[1].trim();
  }

  const biltyMatch = rawText.match(/\b(?:bilty|builty|lr|gr|consignment|rr|e-way|eway)[\s\.\#\:\-]*([A-Za-z0-9\/\-]+)\b/i);
  if (biltyMatch && biltyMatch[1] && !/^(no|date|iper)$/i.test(biltyMatch[1])) {
    meta.biltyNo = biltyMatch[1].trim();
  }

  const vehMatch = rawText.match(/\b([A-Z]{2}[-\s]?[0-9]{1,2}[-\s]?[A-Z]{1,3}[-\s]?[0-9]{4})\b/i);
  if (vehMatch && vehMatch[1]) {
    meta.vehicleNo = vehMatch[1].toUpperCase().replace(/\s+/g, "-");
  }

  // 5. Round Off Amount
  const roundMatch = rawText.match(/\b(?:round\s*off|rounded\s*off|r\/o)[\s\w\/\(\)\:\-]+?([+-]?\d+(?:\.\d+)?)\b/i);
  if (roundMatch && roundMatch[1]) {
    meta.roundOff = parseFloat(roundMatch[1]);
  }

  // 6. CGST, SGST, IGST & Grand Total
  const cgstMatch = rawText.match(/\bCGST\s+([\d,]+(?:\.\d+)?)/i);
  if (cgstMatch) meta.cgst = parseFloat(cgstMatch[1].replace(/,/g, ""));

  const sgstMatch = rawText.match(/\bSGST\s+([\d,]+(?:\.\d+)?)/i);
  if (sgstMatch) meta.sgst = parseFloat(sgstMatch[1].replace(/,/g, ""));

  const igstMatch = rawText.match(/\bIGST\s+([\d,]+(?:\.\d+)?)/i);
  if (igstMatch) meta.igst = parseFloat(igstMatch[1].replace(/,/g, ""));

  meta.totalTax = +(meta.cgst + meta.sgst + meta.igst).toFixed(2);

  const totalMatch = rawText.match(/\bTotal\s+(?:[\d\.]+\s+)?([\d,]+(?:\.\d{2})?)\r?\nAmount\s*Chargeable/i) ||
                     rawText.match(/\b(?:grand\s*total|total\s*amount|total\s*payable)[\s\:\.\-₹Rs]*([\d,]+(?:\.\d{2})?)\b/i);
  if (totalMatch) {
    meta.totalAmount = parseFloat(totalMatch[1].replace(/,/g, ""));
  }

  // 7. Bank Details (Wholesale / Supplier Invoices - excluding e-invoice ack numbers)
  const bankMatch = rawText.match(/\b(UBI|SBI|HDFC|ICICI|PNB|BOB|AXIS|CANARA|UNION)\s*(?:No\.?|A\/c)?\s*:\s*([0-9]{9,18})\b/i);
  if (bankMatch) {
    meta.bankDetails.bankName = bankMatch[1].toUpperCase();
    meta.bankDetails.accountNo = bankMatch[2].trim();
  } else {
    const acMatch = rawText.match(/\b(?:a\/c\s*(?:no)?|account\s*(?:no)?)[\s\.\:\-]*([0-9]{9,18})\b/i);
    if (acMatch && acMatch[1] && !/^(1826\d{11})$/.test(acMatch[1])) {
      meta.bankDetails.accountNo = acMatch[1].trim();
    }
  }

  const ifscMatch = rawText.match(/\b(?:IFSC[\s\:]*)?([A-Z]{4}0[A-Z0-9]{6})\b/i);
  if (ifscMatch) {
    meta.bankDetails.ifsc = ifscMatch[1].toUpperCase();
  }

  const upiMatch = rawText.match(/\b([a-zA-Z0-9.\-_]{2,30}@[a-zA-Z]{2,15})\b/i);
  if (upiMatch && upiMatch[1] && !upiMatch[1].includes("gmail") && !upiMatch[1].includes("yahoo")) {
    meta.bankDetails.upiId = upiMatch[1].trim();
  }

  // 8. Seller Name (Top of invoice before GSTIN, skipping e-Invoice / IRN metadata)
  for (let i = 0; i < Math.min(lines.length, 15); i++) {
    const l = lines[i];
    if (/^(tax\s*invoice|e-invoice|irn\s*:|ack\s*no|ack\s*date|this\s*is|original|duplicate|retail\s*invoice|bill\s*of\s*supply)/i.test(l)) continue;
    if (l.includes("GSTIN") || l.includes("E-Mail") || l.includes("Phone") || l.includes("Mobile") || l.includes("Pin code") || l.includes("UBI")) continue;
    if (l.length >= 3 && l.length <= 60 && !/^\d+$/.test(l)) {
      meta.sellerName = l.replace(/^['"]|['"]$/g, "").replace(/^(m\/s\.?|shree|sri)\s*/i, "").trim();
      break;
    }
  }

  // 9. Buyer / Customer Name (Under Buyer or Consignee headers)
  for (let i = 0; i < lines.length; i++) {
    if (/^buyer$/i.test(lines[i]) || /^consignee$/i.test(lines[i])) {
      if (lines[i + 1] && !/^(sadar|state|gstin|pin|chhattisgarh|address|road)/i.test(lines[i + 1])) {
        meta.buyerName = lines[i + 1].replace(/^(m\/s\.?|shree|sri)\s*/i, "").trim();
        break;
      }
    }
  }

  if (!meta.buyerName) {
    const buyerMatch = rawText.match(/\b(?:buyer\s*(?:\(bill\s*to\))?|billed\s*to|consignee|customer)[\s\.\:\-]+([A-Za-z0-9\s,\.\-&]+?)(?:\r?\n|gstin|state|pan|mob|phone|address|$)/i);
    if (buyerMatch && buyerMatch[1] && buyerMatch[1].trim().length >= 3) {
      meta.buyerName = buyerMatch[1].replace(/^(m\/s\.?|shree|sri)\s*/i, "").trim();
    }
  }

  meta.partyName = meta.sellerName || meta.buyerName || "";

  // 10. Additional Charges (Freight / Cartage / Hamali / Packaging)
  for (let i = 0; i < lines.length; i++) {
    if (/cartage|freight|carriage|hamali|हमाली|भाड़ा|packaging|transport/i.test(lines[i])) {
      const combined = lines[i] + " " + (lines[i + 1] || "");
      const amtMatch = combined.match(/\b(\d{2,5})\b(?!\s*\%)/g);
      if (amtMatch) {
        const possibleAmt = amtMatch.map(Number).find(n => n !== 996791 && n > 0 && n < 100000);
        if (possibleAmt && !meta.additionalCharges.some(c => c.amount === possibleAmt)) {
          meta.additionalCharges.push({ name: "लोकल भाड़ा / Cartage (Freight)", amount: possibleAmt });
        }
      }
    }
  }

  return meta;
}

/**
 * 3. PARSE LINE ITEMS — Dual-Engine (B2B Multi-Line Table + Single-Line POS Tabular)
 */
export function parseLineItems(rawText) {
  if (!rawText || typeof rawText !== "string") return [];

  const lines = rawText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

  // -------------------------------------------------------------
  // STRATEGY 1: MULTI-LINE B2B TABLE PARSER (Tally / BizAnalyst / Marg / Busy)
  // -------------------------------------------------------------
  const isB2BTable = lines.some(l => /Description\s*of\s*Goods/i.test(l) || /^Sr\s*No\.?/i.test(l));

  if (isB2BTable) {
    let inItemTable = false;
    let currentItem = null;
    const b2bItems = [];

    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];

      if (/^Sr\s*No\.?\s*Description\s*of\s*Goods/i.test(l) || /Description\s*of\s*Goods/i.test(l)) {
        inItemTable = true;
        continue;
      }

      if (inItemTable) {
        // Table End markers
        if (/^Cartage/i.test(l) || /^CGST\b/i.test(l) || /^SGST\b/i.test(l) || /^IGST\b/i.test(l) ||
            /^Rounded\s*Off/i.test(l) || /^Total\b/i.test(l) || /^Amount\s*Chargeable/i.test(l) ||
            /^HSN\/SAC\s+Taxable/i.test(l) || /^Declaration/i.test(l)) {
          if (currentItem) {
            b2bItems.push(currentItem);
            currentItem = null;
          }
          if (/^Cartage/i.test(l) || /^CGST\b/i.test(l) || /^Total\b/i.test(l) || /^HSN\/SAC/i.test(l)) {
            inItemTable = false;
          }
          continue;
        }

        // Skip headers & page marks across pages
        if (/^--\s*\d+\s*of\s*\d+\s*--$/i.test(l) || /^Created\s*by/i.test(l) || /^This\s*is\s*a\s*Computer/i.test(l)) {
          continue;
        }

        // New item starts with serial number
        const srMatch = l.match(/^(\d{1,3})\s+([A-Za-z0-9"'\.\-\(\)\s\/\+&]+)$/);
        const expectedSr = b2bItems.length + (currentItem ? 1 : 0) + 1;

        if (srMatch && parseInt(srMatch[1], 10) === expectedSr) {
          if (currentItem) {
            b2bItems.push(currentItem);
          }
          currentItem = {
            rawName: srMatch[2].trim(),
            hsn: "",
            qty: 1,
            unit: "Pcs",
            rate: 0,
            discountPercent: 0,
            amount: 0
          };
          continue;
        }

        if (currentItem) {
          // Line with HSN & Quantity (e.g. "Batch : Primary Batch 73079990 30 NOS" or "73079990 100 NOS")
          const hsnQtyMatch = l.match(/(?:Batch\s*:\s*Primary\s*Batch\s*)?(\d{6,8})\s+([\d\.]+)\s+([A-Za-z]{2,6})/i);
          if (hsnQtyMatch) {
            currentItem.hsn = hsnQtyMatch[1];
            currentItem.qty = parseFloat(hsnQtyMatch[2]);
            currentItem.unit = hsnQtyMatch[3].toUpperCase();
            continue;
          }

          // Line with Rate, Disc %, Amount (e.g. "30 19.49 NOS 584.7" or "10 266 NOS 52.5% 1,263.5")
          const rateDiscMatch = l.match(/^[\d\.]*\s*([\d\.]+)\s+([A-Za-z]{2,6})(?:\s+([\d\.]+)%)?\s+([\d,]+(?:\.\d+)?)$/);
          if (rateDiscMatch) {
            currentItem.rate = parseFloat(rateDiscMatch[1]);
            currentItem.unit = rateDiscMatch[2].toUpperCase();
            if (rateDiscMatch[3]) {
              currentItem.discountPercent = parseFloat(rateDiscMatch[3]);
            }
            currentItem.amount = parseFloat(rateDiscMatch[4].replace(/,/g, ""));
            continue;
          }

          // Skip standalone batch line
          if (/^Batch\s*:\s*Primary\s*Batch/i.test(l)) {
            continue;
          }

          // Subtotal row or isolated amount row
          if (/^[\d,]+(?:\.\d+)?$/.test(l)) {
            if (!currentItem.amount) {
              currentItem.amount = parseFloat(l.replace(/,/g, ""));
            }
            continue;
          }

          // Multi-line description continuation
          if (!/^\d+$/.test(l) && !/^(total|cgst|sgst|amount)/i.test(l)) {
            currentItem.rawName += " " + l.trim();
          }
        }
      }
    }

    if (currentItem) {
      b2bItems.push(currentItem);
    }

    if (b2bItems.length > 0) {
      return b2bItems;
    }
  }

  // -------------------------------------------------------------
  // STRATEGY 2: SINGLE-LINE TABULAR POS / CASH MEMO PARSER
  // -------------------------------------------------------------
  const itemLineRegex6 = /^(.+?)\s+(\d{4,8})\s+(\d+(?:\.\d+)?)\s+([A-Za-z]{2,6})\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)$/;
  const itemLineRegex5Unit = /^(.+?)\s+(\d+(?:\.\d+)?)\s+([A-Za-z]{2,6})\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)$/;
  const itemLineRegex5 = /^(.+?)\s+(\d{4,8})\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)$/;
  const itemLineRegex4 = /^(.+?)\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)$/;
  const itemLineRegex3 = /^(.+?)\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)$/;

  const items = [];
  const skipWords = /invoice|bill|subtotal|total|cgst|sgst|igst|cess|tax|round\s*off|discount|gstin|fssai|phone|mobile|mob|tel|contact|date|dated|cashier|welcome|thank|pin[\s\:\-\.]*\d{4,6}|pincode|address|road|street|nagar|colony|ward|plot|shop\s*no|near|opp|state\s*code|bill\s*to|buyer|consignee|ship\s*to|transport|vehicle|challan|lr\s*no|bank\s*name|ifsc|a\/c|terms\s*&|authorised|authorized|rupees\s*in\s*words|amount\s*in\s*words/i;

  for (const origLine of lines) {
    if (skipWords.test(origLine)) continue;
    const line = origLine.replace(/[|│]/g, " ").replace(/₹|Rs\.?/gi, "").replace(/(\d),(\d)/g, "$1$2").replace(/\s+/g, " ").trim();
    if (!line || line.length < 3) continue;

    // Check 6 columns: Name, HSN, Qty, Unit, Rate, Amount
    const match6 = line.match(itemLineRegex6);
    if (match6) {
      const rawName = match6[1].trim();
      if (rawName.length >= 2 && !/^\d+$/.test(rawName)) {
        items.push({
          rawName,
          hsn: match6[2].trim(),
          qty: parseFloat(match6[3]) || 1,
          unit: match6[4].trim(),
          rate: parseFloat(match6[5]) || 0,
          amount: parseFloat(match6[6]) || 0,
        });
        continue;
      }
    }

    // Check 5 columns with Unit: Name, Qty, Unit, Rate, Amount
    const match5Unit = line.match(itemLineRegex5Unit);
    if (match5Unit) {
      const rawName = match5Unit[1].trim();
      if (rawName.length >= 2 && !/^\d+$/.test(rawName)) {
        items.push({
          rawName,
          hsn: "",
          qty: parseFloat(match5Unit[2]) || 1,
          unit: match5Unit[3].trim(),
          rate: parseFloat(match5Unit[4]) || 0,
          amount: parseFloat(match5Unit[5]) || 0,
        });
        continue;
      }
    }

    // Check 5 columns: Name, HSN, Qty, Rate, Amount
    const match5 = line.match(itemLineRegex5);
    if (match5) {
      const rawName = match5[1].trim();
      if (rawName.length >= 2 && !/^\d+$/.test(rawName)) {
        items.push({
          rawName,
          hsn: match5[2].trim(),
          qty: parseFloat(match5[3]) || 1,
          rate: parseFloat(match5[4]) || 0,
          amount: parseFloat(match5[5]) || 0,
        });
        continue;
      }
    }

    // Check 4 columns: Name, Qty, Rate, Amount
    const match4 = line.match(itemLineRegex4);
    if (match4) {
      const rawName = match4[1].trim();
      if (rawName.length >= 2 && !/^\d+$/.test(rawName)) {
        items.push({
          rawName,
          hsn: "",
          qty: parseFloat(match4[2]) || 1,
          rate: parseFloat(match4[3]) || 0,
          amount: parseFloat(match4[4]) || 0,
        });
        continue;
      }
    }

    // Check 3 columns fallback: Name, Qty, Total
    const match3 = line.match(itemLineRegex3);
    if (match3) {
      const rawName = match3[1].trim();
      if (rawName.length >= 2 && !/^\d+$/.test(rawName)) {
        const qty = parseFloat(match3[2]) || 1;
        const total = parseFloat(match3[3]) || 0;
        const rate = qty > 0 ? +(total / qty).toFixed(2) : total;
        items.push({
          rawName,
          hsn: "",
          qty,
          rate,
          amount: total,
        });
        continue;
      }
    }

    // Flexible Trailing Number Heuristic
    const tokens = line.split(" ");
    if (tokens.length >= 3) {
      const lastToken = tokens[tokens.length - 1];
      const secondLast = tokens[tokens.length - 2];
      const thirdLast = tokens[tokens.length - 3];

      const numLast = parseFloat(lastToken);
      const numSecond = parseFloat(secondLast);
      const numThird = parseFloat(thirdLast);

      if (!isNaN(numLast) && !isNaN(numSecond) && !isNaN(numThird) && numLast > 0 && numSecond > 0 && numThird > 0) {
        const namePart = tokens.slice(0, tokens.length - 3).join(" ").trim();
        if (namePart.length >= 2 && !/^\d+$/.test(namePart)) {
          items.push({
            rawName: namePart,
            hsn: "",
            qty: numThird,
            rate: numSecond,
            amount: numLast
          });
          continue;
        }
      }

      if (!isNaN(numLast) && !isNaN(numSecond) && numLast > 0 && numSecond > 0) {
        const namePart = tokens.slice(0, tokens.length - 2).join(" ").trim();
        if (namePart.length >= 2 && !/^\d+$/.test(namePart)) {
          const qty = numSecond;
          const total = numLast;
          const rate = qty > 0 ? +(total / qty).toFixed(2) : total;
          items.push({
            rawName: namePart,
            hsn: "",
            qty,
            rate,
            amount: total
          });
          continue;
        }
      }
    }

    // Flexible Single Trailing/Leading Quantity (When 'नग' / 'pc' is omitted on slips, or weights like '500 ग्राम')
    // e.g. "4\" Pipe 17", "4\" एल्बो 16", "1 1/2\" x 1\" Bush 3", "Teflon Tape 8", "स्टील खिल्ला 500 ग्राम"
    const singleTrailingMatch = line.match(/^(.+?)(?:\s*[:\-–]\s*|\s+)(\d{1,4}(?:\.\d+)?)\s*(नग|pcs?|nos?|pkts?|packets?|ग्राम|gm|g|किलो|kgs?|kg|लीटर|ltr|l|ml|मीटर|mtr|m|फिट|ft|feet|बंडल|bundle|रोल|roll|पेटी|box)?$/i);
    if (singleTrailingMatch) {
      const rawName = singleTrailingMatch[1].trim();
      const q = parseFloat(singleTrailingMatch[2]);
      const matchedUnit = (singleTrailingMatch[3] || "").toLowerCase();
      let normalizedUnit = "Pcs";
      if (/ग्राम|gm|g\b/i.test(matchedUnit)) normalizedUnit = "Gram";
      else if (/किलो|kg/i.test(matchedUnit)) normalizedUnit = "Kg";
      else if (/लीटर|ltr|l\b/i.test(matchedUnit)) normalizedUnit = "Ltr";
      else if (/ml/i.test(matchedUnit)) normalizedUnit = "ml";
      else if (/मीटर|mtr|m\b/i.test(matchedUnit)) normalizedUnit = "Mtr";
      else if (/फिट|ft|feet/i.test(matchedUnit)) normalizedUnit = "Ft";
      else if (/बंडल|bundle/i.test(matchedUnit)) normalizedUnit = "Bundle";
      else if (/रोल|roll/i.test(matchedUnit)) normalizedUnit = "Roll";
      else if (/पेटी|box/i.test(matchedUnit)) normalizedUnit = "Box";

      if (rawName.length >= 2 && !/^\d+$/.test(rawName) && q > 0 && q < 100000) {
        items.push({
          rawName,
          hsn: "",
          qty: q,
          unit: normalizedUnit,
          rate: 0,
          amount: 0
        });
        continue;
      }
    }

    const leadingQtyMatch = line.match(/^(\d{1,4}(?:\.\d+)?)\s*(नग|pcs?|nos?|pkts?|packets?|ग्राम|gm|g|किलो|kgs?|kg|लीटर|ltr|l|ml|मीटर|mtr|m|फिट|ft|feet|बंडल|bundle|रोल|roll|पेटी|box)?\s*[:\-–]\s*(.+)$/i);
    if (leadingQtyMatch) {
      const q = parseFloat(leadingQtyMatch[1]);
      const matchedUnit = (leadingQtyMatch[2] || "").toLowerCase();
      let normalizedUnit = "Pcs";
      if (/ग्राम|gm|g\b/i.test(matchedUnit)) normalizedUnit = "Gram";
      else if (/किलो|kg/i.test(matchedUnit)) normalizedUnit = "Kg";
      else if (/लीटर|ltr|l\b/i.test(matchedUnit)) normalizedUnit = "Ltr";
      else if (/ml/i.test(matchedUnit)) normalizedUnit = "ml";
      else if (/मीटर|mtr|m\b/i.test(matchedUnit)) normalizedUnit = "Mtr";
      else if (/फिट|ft|feet/i.test(matchedUnit)) normalizedUnit = "Ft";
      else if (/बंडल|bundle/i.test(matchedUnit)) normalizedUnit = "Bundle";
      else if (/रोल|roll/i.test(matchedUnit)) normalizedUnit = "Roll";
      else if (/पेटी|box/i.test(matchedUnit)) normalizedUnit = "Box";

      const rawName = leadingQtyMatch[3].trim();
      if (rawName.length >= 2 && !/^\d+$/.test(rawName) && q > 0 && q < 100000) {
        items.push({
          rawName,
          hsn: "",
          qty: q,
          unit: normalizedUnit,
          rate: 0,
          amount: 0
        });
        continue;
      }
    }
  }

  return items;
}

/**
 * 4. PARSE STATEMENT / PASSBOOK / LEDGER REPORT
 * Handles:
 * - Indian B2B Ledger Reports (Tally, BizAnalyst, Marg, Busy): "Date Vch Type Vch No. Debit Credit Balance"
 * - Bank Passbooks (HDFC, SBI, PNB, ICICI): "Date Particulars Chq No Debit Credit Balance"
 * - Khata-bahi transaction rows
 */
export function parseStatementReport(rawText) {
  if (!rawText || typeof rawText !== "string") {
    return {
      partyName: "",
      companyName: "",
      accountHolderName: "",
      openingBalance: 0,
      openingBalanceType: "Dr",
      closingBalance: 0,
      closingBalanceType: "Dr",
      totalDebit: 0,
      totalCredit: 0,
      bankDetails: { bankName: "", accountNo: "", ifsc: "" },
      transactions: []
    };
  }

  const lines = rawText.split(/\r?\n/).map(l => l.trim()).filter(Boolean);

  const result = {
    partyName: "",
    companyName: "",
    accountHolderName: "",
    openingBalance: 0,
    openingBalanceType: "Dr",
    closingBalance: 0,
    closingBalanceType: "Dr",
    totalDebit: 0,
    totalCredit: 0,
    bankDetails: { bankName: "", accountNo: "", ifsc: "" },
    transactions: []
  };

  // 1. Detect Company / Party Name in Statement Header
  const ledgerReportIdx = lines.findIndex(l => /ledger\s*report|account\s*statement|party\s*statement|statement\s*of\s*account/i.test(l));
  const headerLines = ledgerReportIdx > 0 ? lines.slice(0, ledgerReportIdx) : lines.slice(0, 10);

  const cleanHeader = headerLines.filter(l => 
    !/^(prop\.|1st|2nd|3rd|floor|near|opp|road|street|m\.g\.|nagar|ward|dist|pin|phone|mob|tel|chowk|market)/i.test(l) &&
    !/(market|road|street|chowk|dist\s*-)/i.test(l) &&
    l.length >= 3 && l.length <= 60 && !/^\d+$/.test(l) &&
    !/^(raipur|bilaspur|delhi|mumbai|nagpur|sarangarh|raigarh)$/i.test(l)
  );

  if (cleanHeader.length >= 1) result.companyName = cleanHeader[0].trim();
  if (cleanHeader.length >= 2) {
    result.accountHolderName = cleanHeader[1].trim();
    result.partyName = cleanHeader[1].trim();
  } else {
    result.partyName = cleanHeader[0]?.trim() || "";
  }

  // 2. Bank Details in Statement
  const bankMatch = rawText.match(/Bank\s*Name\s*:\s*([^\r\n]+)/i);
  if (bankMatch) result.bankDetails.bankName = bankMatch[1].trim();

  const acMatch = rawText.match(/A\/c\s*No\.?\s*:\s*([0-9]{9,18})/i);
  if (acMatch) result.bankDetails.accountNo = acMatch[1].trim();

  const ifscMatch = rawText.match(/IFS\s*Code\s*:\s*(?:&\s*)?([A-Z]{4}0[A-Z0-9]{6})/i) ||
                    rawText.match(/\b([A-Z]{4}0[A-Z0-9]{6})\b/);
  if (ifscMatch) result.bankDetails.ifsc = ifscMatch[1].trim();

  // 3. Opening & Closing Balance
  const opMatch = rawText.match(/Opening\s*Balance\s*([0-9,]+(?:\.[0-9]{1,2})?)\s*(Dr|Cr)?/i);
  if (opMatch) {
    result.openingBalance = parseFloat(opMatch[1].replace(/,/g, ""));
    if (opMatch[2]) result.openingBalanceType = opMatch[2].toUpperCase();
  }

  const clMatch = rawText.match(/Closing\s*Balance\s*([0-9,]+(?:\.[0-9]{1,2})?)\s*(Dr|Cr)?/i);
  if (clMatch) {
    result.closingBalance = parseFloat(clMatch[1].replace(/,/g, ""));
    if (clMatch[2]) result.closingBalanceType = clMatch[2].toUpperCase();
  }

  const totMatch = rawText.match(/Total\s+([0-9,]+(?:\.[0-9]{1,2})?)\s+([0-9,]+(?:\.[0-9]{1,2})?)/i);
  if (totMatch) {
    result.totalDebit = parseFloat(totMatch[1].replace(/,/g, ""));
    result.totalCredit = parseFloat(totMatch[2].replace(/,/g, ""));
  }

  // 4. Parse Table Rows
  const tableHeaderIdx = lines.findIndex(l => /Date\s+Vch\s*Type/i.test(l) || /Date.*(?:Particulars|Details).*(?:Debit|Credit)/i.test(l));
  const startIdx = tableHeaderIdx !== -1 ? tableHeaderIdx + 1 : 0;

  const dateRegex = /^([0-3]?\d[\s\-\/\.](?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[\s\-\/\.](?:20\d{2}|\d{2})|[0-3]?\d[\/\-\.][0-1]?\d[\/\-\.](?:20)?\d{2,4})\b/i;

  const rows = [];

  for (let i = startIdx; i < lines.length; i++) {
    const l = lines[i];

    if (/^Total\b/i.test(l) || /^Closing\s*Balance/i.test(l) || /^Created\s*by/i.test(l) || /^--\s*\d+/i.test(l)) {
      continue;
    }

    const dMatch = l.match(dateRegex);
    if (!dMatch) continue;

    const rawDate = dMatch[1];
    const stdDate = parseIndianDate(rawDate);
    const rest = l.substring(dMatch[0].length).trim();

    let balance = 0;
    let balanceType = "Dr";
    let working = rest;

    // Check trailing balance + Dr/Cr
    const balMatch = working.match(/([0-9,]+(?:\.[0-9]{1,2})?)\s*(Dr|Cr)?\s*$/i);
    if (balMatch) {
      balance = parseFloat(balMatch[1].replace(/,/g, ""));
      if (balMatch[2]) balanceType = balMatch[2].toUpperCase();
      working = working.substring(0, balMatch.index).trim();
    }

    // Check transaction amount before balance
    let txAmount = 0;
    const amtMatch = working.match(/([0-9,]+(?:\.[0-9]{1,2})?)\s*$/);
    if (amtMatch) {
      txAmount = parseFloat(amtMatch[1].replace(/,/g, ""));
      working = working.substring(0, amtMatch.index).trim();
    }

    const narration = working.trim() || "प्रविष्टि";

    const isSalesOrDebit = /sales|sale|debit\s*note|\bdr\b|payment|diya|withdrawal/i.test(narration);
    const isReceiptOrCredit = /receipt|recpt|credit\s*note|\bcr\b|deposit|jama|aaya/i.test(narration);

    let debit = 0;
    let credit = 0;

    if (isReceiptOrCredit && !isSalesOrDebit) {
      credit = txAmount;
    } else {
      debit = txAmount;
    }

    rows.push({
      date: stdDate,
      rawDate,
      details: narration,
      debit,
      credit,
      balance,
      balanceType
    });
  }

  // If no rows found with structured format, fallback to line-by-line numeric extraction
  if (rows.length === 0) {
    for (const line of lines) {
      const cleaned = line.replace(/[|│]/g, " ").trim();
      const dM = cleaned.match(/\b([0-3]?\d[\/\-\.][0-1]?\d[\/\-\.](?:20)?\d{2,4})\b/);
      if (!dM) continue;

      const dateStr = dM[1];
      const afterDate = cleaned.replace(dateStr, " ").trim();
      const numMatches = [...afterDate.matchAll(/(?:₹|Rs\.?)?\s*([+-]?\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)/g)]
        .map(m => parseFloat(m[1].replace(/,/g, "")))
        .filter(n => !isNaN(n) && n > 0);

      if (numMatches.length === 0) continue;

      let narration = afterDate;
      numMatches.forEach(n => {
        narration = narration.replace(new RegExp(`(?:₹|Rs\\.?)?\\s*${n.toString()}`, 'g'), " ");
      });
      narration = narration.replace(/[\s\-_]+/g, " ").trim() || "खाता प्रविष्टि";

      const isCr = /\b(cr|credit|jama|जमा|received|deposit)\b/i.test(cleaned);
      let d = 0, c = 0, b = 0;
      if (numMatches.length >= 3) {
        d = numMatches[0]; c = numMatches[1]; b = numMatches[2];
      } else if (numMatches.length === 2) {
        if (isCr) c = numMatches[0]; else d = numMatches[0];
        b = numMatches[1];
      } else if (numMatches.length === 1) {
        if (isCr) c = numMatches[0]; else d = numMatches[0];
      }
      rows.push({
        date: parseIndianDate(dateStr) || dateStr,
        details: narration,
        debit: d,
        credit: c,
        balance: b,
        balanceType: isCr ? "Cr" : "Dr"
      });
    }
  }

  result.transactions = rows;
  return result;
}

export function parseStatementRows(rawText) {
  const rep = parseStatementReport(rawText);
  return rep.transactions || [];
}
