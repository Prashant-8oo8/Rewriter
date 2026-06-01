/* ============================================
   ResumeAI — Main Extension Logic
   ============================================ */

(function () {
  "use strict";

  // ── State ──
  let selectedProvider = "gemini";
  let resumeText = "";
  let resumeFileName = "";
  let lastResult = null;

  // ── DOM Refs ──
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => document.querySelectorAll(sel);

  const els = {
    tabs: $$(".tab"),
    tabContents: $$(".tab-content"),
    apiWarning: $("#api-key-warning"),
    goToSettings: $("#go-to-settings"),
    providerBtns: $$(".provider-btn"),
    uploadArea: $("#upload-area"),
    resumeFile: $("#resume-file"),
    fileInfo: $("#file-info"),
    fileName: $("#file-name"),
    fileSize: $("#file-size"),
    removeFile: $("#remove-file"),
    jobDesc: $("#job-desc"),
    charCount: $("#char-count"),
    btnAnalyze: $("#btn-analyze"),
    btnText: $(".btn-text"),
    spinner: $(".spinner"),
    resultsEmpty: $("#results-empty"),
    resultsContent: $("#results-content"),
    scoreNumber: $("#score-number"),
    scoreTitle: $("#score-title"),
    scoreRingFill: $("#score-ring-fill"),
    resultSummary: $("#result-summary"),
    resultStrengths: $("#result-strengths"),
    resultWeaknesses: $("#result-weaknesses"),
    resultSuggestions: $("#result-suggestions"),
    resultKeywords: $("#result-keywords"),
    resultRewrite: $("#result-rewrite"),
    btnExportPdf: $("#btn-export-pdf"),
    btnExportDocx: $("#btn-export-docx"),
    historyEmpty: $("#history-empty"),
    historyList: $("#history-list"),
    btnClearHistory: $("#btn-clear-history"),
    keyGemini: $("#key-gemini"),
    keyOpenai: $("#key-openai"),
    keyOpenrouter: $("#key-openrouter"),
    btnSaveKeys: $("#btn-save-keys"),
    btnHistory: $("#btn-history"),
    btnSettings: $("#btn-settings"),
    toastContainer: $("#toast-container"),
  };

  // ── Constants ──
  const MAX_FILE_SIZE = 500 * 1024; // 500KB
  const HISTORY_MAX = 10;
  const FETCH_TIMEOUT_MS = 60000; // 60 seconds
  const SCORE_RING_CIRCUMFERENCE = 2 * Math.PI * 52; // ~326.73
  const INPUT_LENGTH_WARNING = 100000; // characters

  // ── Inject SVG gradient for score ring ──
  const svgNS = "http://www.w3.org/2000/svg";
  const defs = document.createElementNS(svgNS, "defs");
  const grad = document.createElementNS(svgNS, "linearGradient");
  grad.setAttribute("id", "scoreGradient");
  grad.setAttribute("x1", "0%"); grad.setAttribute("y1", "0%");
  grad.setAttribute("x2", "100%"); grad.setAttribute("y2", "100%");
  const s1 = document.createElementNS(svgNS, "stop");
  s1.setAttribute("offset", "0%"); s1.setAttribute("stop-color", "#6C63FF");
  const s2 = document.createElementNS(svgNS, "stop");
  s2.setAttribute("offset", "100%"); s2.setAttribute("stop-color", "#3B82F6");
  grad.appendChild(s1); grad.appendChild(s2); defs.appendChild(grad);
  $(".score-ring").appendChild(defs);

  // ── Toast System ──
  function showToast(message, type = "info", duration = 3500) {
    const toast = document.createElement("div");
    toast.className = `toast ${type}`;
    toast.textContent = message;
    els.toastContainer.appendChild(toast);
    setTimeout(() => {
      toast.style.animation = "toastOut 300ms ease-in forwards";
      setTimeout(() => toast.remove(), 300);
    }, duration);
  }

  // ── Tab Navigation ──
  function switchTab(tabName) {
    els.tabs.forEach((t) => {
      const isActive = t.dataset.tab === tabName;
      t.classList.toggle("active", isActive);
      t.setAttribute("aria-selected", isActive ? "true" : "false");
    });
    els.tabContents.forEach((tc) => tc.classList.toggle("active", tc.id === `tab-${tabName}`));
    if (tabName === "history") loadHistory();
  }

  els.tabs.forEach((t) => t.addEventListener("click", () => switchTab(t.dataset.tab)));
  els.btnHistory.addEventListener("click", () => switchTab("history"));
  els.btnSettings.addEventListener("click", () => switchTab("settings"));
  if (els.goToSettings) els.goToSettings.addEventListener("click", (e) => { e.preventDefault(); switchTab("settings"); });

  // ── Provider Selection ──
  els.providerBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      els.providerBtns.forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      selectedProvider = btn.dataset.provider;
      checkApiKey();
      // Persist provider choice
      chrome.storage.local.set({ selectedProvider });
    });
  });

  // ── File Upload ──
  els.uploadArea.addEventListener("click", () => els.resumeFile.click());

  els.uploadArea.addEventListener("dragover", (e) => {
    e.preventDefault();
    e.stopPropagation();
    els.uploadArea.classList.add("drag-over");
  });

  els.uploadArea.addEventListener("dragleave", (e) => {
    e.stopPropagation();
    els.uploadArea.classList.remove("drag-over");
  });

  els.uploadArea.addEventListener("drop", (e) => {
    e.preventDefault();
    e.stopPropagation();
    els.uploadArea.classList.remove("drag-over");
    if (e.dataTransfer.files.length) handleFile(e.dataTransfer.files[0]);
  });

  els.resumeFile.addEventListener("change", (e) => {
    if (e.target.files.length) handleFile(e.target.files[0]);
  });

  els.removeFile.addEventListener("click", () => {
    resumeText = "";
    resumeFileName = "";
    els.resumeFile.value = "";
    els.fileInfo.classList.add("hidden");
    els.uploadArea.classList.remove("hidden");
    chrome.storage.local.remove("draftResumeText");
  });

  async function handleFile(file) {
    const ext = file.name.split(".").pop().toLowerCase();
    const allowed = ["pdf", "docx", "txt", "md"];
    
    if (!allowed.includes(ext)) {
      showToast("Unsupported file. Use PDF, DOCX, TXT, or MD.", "error");
      return;
    }

    showToast("Reading file...", "info");

    try {
      let text = "";

      if (ext === "pdf") {
        text = await extractPDF(file);
      } else if (ext === "docx") {
        text = await extractDOCX(file);
      } else {
        // txt or md — use FileReader
        text = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = (e) => resolve(e.target.result);
          reader.onerror = () => reject(new Error("File read failed"));
          reader.readAsText(file);
        });
      }

      text = text.trim();
      if (!text) {
        showToast("File appears empty or could not be read.", "error");
        return;
      }

      resumeText = text;

      // Save to storage
      chrome.storage.local.set({ 
        savedResume: text, 
        savedResumeFilename: file.name 
      });

      // Update UI to show file loaded
      resumeFileName = file.name;
      els.fileName.textContent = file.name;
      els.fileSize.textContent = formatBytes(file.size);
      els.uploadArea.classList.add("hidden");
      els.fileInfo.classList.remove("hidden");
      showToast("Resume loaded successfully!", "success");

    } catch (err) {
      showToast("Could not read file: " + err.message, "error");
    }
  }

  async function extractPDF(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = async (e) => {
        try {
          const typedArray = new Uint8Array(e.target.result);
          
          // pdfjsLib must be loaded from lib/pdf.min.js
          const pdfjsLib = window.pdfjsLib 
            || window["pdfjs-dist/build/pdf"] 
            || window.pdfjsDistBuildPdf
            || globalThis.pdfjsLib;

          console.log("pdfjsLib loaded:", typeof pdfjsLib, Object.keys(window).filter(k => k.toLowerCase().includes("pdf")));

          if (!pdfjsLib) {
            throw new Error("pdf.js library not loaded. Check lib/pdf.min.js exists.");
          }

          pdfjsLib.GlobalWorkerOptions.workerSrc = 
            chrome.runtime.getURL("lib/pdf.worker.min.js");
          
          const pdf = await pdfjsLib.getDocument({ data: typedArray }).promise;
          let fullText = "";
          
          for (let i = 1; i <= pdf.numPages; i++) {
            const page = await pdf.getPage(i);
            const content = await page.getTextContent();
            const pageText = content.items.map(item => item.str).join(" ");
            fullText += pageText + "\n\n";
          }
          
          resolve(fullText);
        } catch (err) {
          reject(new Error("PDF parsing failed: " + err.message));
        }
      };
      reader.onerror = () => reject(new Error("Could not read PDF file"));
      reader.readAsArrayBuffer(file);
    });
  }

  async function extractDOCX(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = async (e) => {
        try {
          const result = await mammoth.extractRawText({ 
            arrayBuffer: e.target.result 
          });
          if (!result.value) throw new Error("No text found in DOCX");
          resolve(result.value);
        } catch (err) {
          reject(new Error("DOCX parsing failed: " + err.message));
        }
      };
      reader.onerror = () => reject(new Error("Could not read DOCX file"));
      reader.readAsArrayBuffer(file);
    });
  }

  function formatBytes(bytes) {
    if (bytes < 1024) return bytes + " B";
    return (bytes / 1024).toFixed(1) + " KB";
  }

  // ── Character Count + Draft Persistence ──
  let jobDescTimeout;
  els.jobDesc.addEventListener("input", () => {
    els.charCount.textContent = els.jobDesc.value.length;
    clearTimeout(jobDescTimeout);
    jobDescTimeout = setTimeout(() => {
      chrome.storage.local.set({ draftJobDesc: els.jobDesc.value });
    }, 500);
  });

  // ── Storage Helper ──
  function safeStorageGet(keys) {
    return new Promise((resolve) => {
      chrome.storage.local.get(keys, (data) => {
        if (chrome.runtime.lastError) {
          console.warn("Storage access failed:", chrome.runtime.lastError.message);
          resolve({});
          return;
        }
        resolve(data);
      });
    });
  }

  function safeStorageSet(data) {
    return new Promise((resolve) => {
      chrome.storage.local.set(data, () => {
        if (chrome.runtime.lastError) {
          console.warn("Storage write failed:", chrome.runtime.lastError.message);
        }
        resolve();
      });
    });
  }

  // ── API Key Check ──
  async function checkApiKey() {
    const data = await safeStorageGet(["keys"]);
    const keys = data.keys || {};
    const hasKey = !!keys[selectedProvider];
    els.apiWarning.classList.toggle("hidden", hasKey);
  }

  // ── Settings: Load & Save Keys ──
  async function loadKeys() {
    const data = await safeStorageGet(["keys"]);
    const keys = data.keys || {};
    els.keyGemini.value = keys.gemini || "";
    els.keyOpenai.value = keys.openai || "";
    els.keyOpenrouter.value = keys.openrouter || "";
  }

  els.btnSaveKeys.addEventListener("click", async () => {
    const keys = {
      gemini: els.keyGemini.value.trim(),
      openai: els.keyOpenai.value.trim(),
      openrouter: els.keyOpenrouter.value.trim(),
    };

    // Basic format validation
    if (keys.gemini && !keys.gemini.startsWith("AIza")) {
      showToast("Gemini key format looks incorrect (should start with AIza).", "warning");
    }
    if (keys.openai && !keys.openai.startsWith("sk-")) {
      showToast("OpenAI key format looks incorrect (should start with sk-).", "warning");
    }

    await safeStorageSet({ keys });
    showToast("API keys saved successfully!", "success");
    checkApiKey();
  });

  // Toggle key visibility
  $$(".toggle-visibility").forEach((btn) => {
    btn.addEventListener("click", () => {
      const input = $(`#${btn.dataset.target}`);
      input.type = input.type === "password" ? "text" : "password";
    });
  });

  // ── Fetch with Timeout ──
  async function fetchWithTimeout(url, options, timeoutMs = FETCH_TIMEOUT_MS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { ...options, signal: controller.signal });
      return res;
    } catch (err) {
      if (err.name === "AbortError") {
        throw new Error("Request timed out. The API took too long to respond. Please try again.");
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  // ── Handle API Error Responses ──
  async function handleApiError(res, providerName) {
    if (res.status === 401) {
      throw new Error(`Invalid ${providerName} API key. Please check your key in Settings.`);
    }
    if (res.status === 403) {
      throw new Error(`${providerName} access forbidden. Your key may lack permissions or quota.`);
    }
    if (res.status === 429) {
      throw new Error("Rate limited. Please wait a minute before trying again.");
    }
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error?.message || `${providerName} API error: ${res.status}`);
  }

  // ── LLM API Calls ──
  const SYSTEM_PROMPT = `You are a professional resume analyst. Analyze the provided resume against the job description.

Return ONLY a valid JSON object with these fields:
- "score": a number between 0 and 100
- "summary": a 2-3 sentence overview string
- "strengths": an array of strength strings
- "weaknesses": an array of weakness strings
- "suggestions": an array of suggestion strings
- "missing_keywords": an array of keyword strings the resume is missing
- "rewritten_resume": the full improved resume as a plain text string

The rewritten_resume field must use this exact markdown format:
# FULL NAME
email | phone | linkedin | location

## PROFESSIONAL SUMMARY
2-3 sentence summary here

## WORK EXPERIENCE
### Job Title — Company Name (Start Date – End Date)
- Achievement bullet point using action verbs and metrics
- Achievement bullet point
- Achievement bullet point

## EDUCATION
### Degree — Institution Name (Year)
- Relevant detail if needed

## SKILLS
**Category:** skill1, skill2, skill3

## CERTIFICATIONS (if any)
- Certification name

Use ## for section headers. Use ### for job titles/degrees. 
Use - for bullet points. Use **text** for bold labels.
Do not use HTML. Do not add extra blank lines between bullets.

Do not include any text outside the JSON object. Do not use markdown code fences.`;

  function buildUserPrompt(resume, jobDesc) {
    return `RESUME:\n${resume}\n\nJOB DESCRIPTION:\n${jobDesc}`;
  }

  async function callGemini(apiKey, resume, jobDesc) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${apiKey}`;
    const res = await fetchWithTimeout(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: SYSTEM_PROMPT }] },
        contents: [{ parts: [{ text: buildUserPrompt(resume, jobDesc) }] }],
        generationConfig: { temperature: 0.4, maxOutputTokens: 4096 },
      }),
    });
    if (!res.ok) await handleApiError(res, "Gemini");
    const data = await res.json();
    return data.candidates?.[0]?.content?.parts?.[0]?.text || "";
  }

  async function callOpenAI(apiKey, resume, jobDesc) {
    const res = await fetchWithTimeout("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: "gpt-4o-mini",
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: buildUserPrompt(resume, jobDesc) },
        ],
        temperature: 0.4,
        max_tokens: 4096,
      }),
    });
    if (!res.ok) await handleApiError(res, "OpenAI");
    const data = await res.json();
    return data.choices?.[0]?.message?.content || "";
  }

  async function callOpenRouter(apiKey, resume, jobDesc) {
    const OPENROUTER_MODELS = [
      "google/gemma-4-31b-it:free",
      "meta-llama/llama-3.1-8b-instruct:free",
      "mistralai/mistral-7b-instruct:free"
    ];
    const res = await fetchWithTimeout("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
        "HTTP-Referer": "chrome-extension://resume-analyzer",
        "X-Title": "ResumeAI Analyzer"
      },
      body: JSON.stringify({
        model: "google/gemma-4-31b-it:free",
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: buildUserPrompt(resume, jobDesc) },
        ],
        temperature: 0.4,
        max_tokens: 4096,
      }),
    });
    if (res.status === 401) throw new Error("Invalid OpenRouter API key. Check Settings.");
    if (res.status === 429) throw new Error("Rate limited. Wait a moment and try again.");
    if (res.status === 404) throw new Error("Model not found. It may have been removed.");
    if (!res.ok) throw new Error(`OpenRouter error ${res.status}. Try again.`);
    const data = await res.json();
    return data.choices?.[0]?.message?.content || "";
  }

  // ── Robust JSON Extraction ──
  function extractJSON(raw) {
    let cleaned = raw.trim();
    // Strip markdown fences (handles text before/after fences)
    cleaned = cleaned.replace(/```(?:json)?\s*/gi, "").replace(/```/g, "");
    
    // Find JSON boundaries (either object or array)
    const firstBrace = cleaned.indexOf("{");
    const lastBrace = cleaned.lastIndexOf("}");
    const firstBracket = cleaned.indexOf("[");
    const lastBracket = cleaned.lastIndexOf("]");
    
    let firstIdx = firstBrace;
    let lastIdx = lastBrace;
    
    if (firstBracket !== -1 && (firstBrace === -1 || firstBracket < firstBrace)) {
      firstIdx = firstBracket;
    }
    if (lastBracket !== -1 && (lastBrace === -1 || lastBracket > lastBrace)) {
      lastIdx = lastBracket;
    }
    
    if (firstIdx === -1 || lastIdx <= firstIdx) {
      throw new Error("Could not find JSON in response.");
    }
    
    cleaned = cleaned.substring(firstIdx, lastIdx + 1);
    const parsed = JSON.parse(cleaned);
    return Array.isArray(parsed) ? parsed[0] : parsed;
  }

  async function analyze() {
    // Validate inputs
    if (!resumeText) {
      if (!els.uploadArea.classList.contains("hidden")) {
        els.uploadArea.classList.add("shake");
        setTimeout(() => els.uploadArea.classList.remove("shake"), 600);
      }
      showToast("Please upload your resume first.", "warning");
      return;
    }
    if (!els.jobDesc.value.trim()) {
      showToast("Please paste a job description.", "warning");
      return;
    }

    // Warn about very long input
    const totalChars = resumeText.length + els.jobDesc.value.length;
    if (totalChars > INPUT_LENGTH_WARNING) {
      showToast("Input is very long. Consider shortening for best results.", "info");
    }

    // Check API key
    const keysData = await safeStorageGet(["keys"]);
    const keys = keysData.keys || {};
    const apiKey = keys[selectedProvider];
    if (!apiKey) {
      showToast("No API key for " + selectedProvider + ". Go to Settings to add one.", "error");
      return;
    }

    // Set loading state
    els.btnAnalyze.disabled = true;
    els.btnText.textContent = "Analyzing...";
    els.spinner.classList.remove("hidden");

    try {
      let rawResponse;
      if (selectedProvider === "gemini") {
        rawResponse = await callGemini(apiKey, resumeText, els.jobDesc.value);
      } else if (selectedProvider === "openai") {
        rawResponse = await callOpenAI(apiKey, resumeText, els.jobDesc.value);
      } else {
        rawResponse = await callOpenRouter(apiKey, resumeText, els.jobDesc.value);
      }

      let parsed;
      try {
        parsed = extractJSON(rawResponse);
      } catch {
        showToast("Could not parse response, try again.", "error");
        return;
      }

      lastResult = parsed;
      displayResults(parsed);
      await saveToHistory(parsed, els.jobDesc.value);
      switchTab("results");
      showToast("Analysis complete!", "success");
    } catch (err) {
      showToast(err.message || "An error occurred during analysis.", "error");
    } finally {
      els.btnAnalyze.disabled = false;
      els.btnText.textContent = "Analyze Resume";
      els.spinner.classList.add("hidden");
    }
  }

  els.btnAnalyze.addEventListener("click", analyze);

  // ── Display Results ──
  function displayResults(data) {
    els.resultsEmpty.classList.add("hidden");
    els.resultsContent.classList.remove("hidden");

    // Score animation — reset first for re-animation
    const score = Math.min(100, Math.max(0, parseInt(data.score) || 0));
    els.scoreNumber.textContent = score;
    const offset = SCORE_RING_CIRCUMFERENCE - (score / 100) * SCORE_RING_CIRCUMFERENCE;

    // Reset and re-animate
    els.scoreRingFill.style.transition = "none";
    els.scoreRingFill.style.strokeDashoffset = SCORE_RING_CIRCUMFERENCE;
    // Force reflow before re-enabling transition
    void els.scoreRingFill.offsetWidth;
    els.scoreRingFill.style.transition = "stroke-dashoffset 1.5s cubic-bezier(0.4, 0, 0.2, 1)";
    setTimeout(() => {
      els.scoreRingFill.style.strokeDashoffset = offset;
    }, 50);

    if (score >= 75) els.scoreTitle.textContent = "Great Match!";
    else if (score >= 50) els.scoreTitle.textContent = "Decent Match";
    else els.scoreTitle.textContent = "Needs Improvement";

    // Summary
    els.resultSummary.textContent = data.summary || "No summary provided.";

    // Lists
    renderList(els.resultStrengths, data.strengths);
    renderList(els.resultWeaknesses, data.weaknesses);
    renderList(els.resultSuggestions, data.suggestions);

    // Keywords
    els.resultKeywords.innerHTML = "";
    (data.missing_keywords || []).forEach((kw) => {
      const tag = document.createElement("span");
      tag.className = "keyword-tag";
      tag.textContent = kw;
      els.resultKeywords.appendChild(tag);
    });

    // Rewritten resume
    els.resultRewrite.textContent = data.rewritten_resume || "No rewritten resume provided.";
  }

  function renderList(container, items) {
    container.innerHTML = "";
    (items || []).forEach((item) => {
      const li = document.createElement("li");
      li.textContent = item;
      container.appendChild(li);
    });
  }

  // ── Export PDF ──
  els.btnExportPdf.addEventListener("click", () => {
    if (!lastResult?.rewritten_resume) {
      showToast("No resume to export.", "warning");
      return;
    }
    try {
      exportPDF(lastResult.rewritten_resume);
      showToast("PDF exported!", "success");
    } catch (err) {
      showToast("PDF export failed: " + err.message, "error");
    }
  });

  function exportPDF(text) {
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ unit: "mm", format: "a4" });

    const pageWidth = 210;
    const margin = 18;
    const maxWidth = pageWidth - margin * 2;
    let y = margin;

    const lines = text.split("\n");

    lines.forEach((line) => {
      const trimmed = line.trim();
      if (!trimmed) {
        y += 3; // small gap for empty lines
        return;
      }

      if (trimmed.startsWith("# ")) {
        // Name — large bold header
        doc.setFontSize(18);
        doc.setFont("helvetica", "bold");
        const name = trimmed.replace(/^# /, "");
        doc.text(name, pageWidth / 2, y, { align: "center" });
        y += 8;

      } else if (trimmed.startsWith("## ")) {
        // Section header
        if (y > margin + 5) y += 3;
        doc.setFontSize(11);
        doc.setFont("helvetica", "bold");
        const header = trimmed.replace(/^## /, "").toUpperCase();
        doc.text(header, margin, y);
        // Underline
        doc.setDrawColor(100, 100, 100);
        doc.setLineWidth(0.3);
        doc.line(margin, y + 1, pageWidth - margin, y + 1);
        y += 6;

      } else if (trimmed.startsWith("### ")) {
        // Job title / degree
        doc.setFontSize(10);
        doc.setFont("helvetica", "bold");
        const title = trimmed.replace(/^### /, "");
        const splitTitle = doc.splitTextToSize(title, maxWidth);
        doc.text(splitTitle, margin, y);
        y += splitTitle.length * 5;

      } else if (trimmed.startsWith("- ")) {
        // Bullet point
        doc.setFontSize(9.5);
        doc.setFont("helvetica", "normal");
        const bullet = "•  " + trimmed.replace(/^- /, "");
        const splitBullet = doc.splitTextToSize(bullet, maxWidth - 4);
        doc.text(splitBullet, margin + 3, y);
        y += splitBullet.length * 4.5;

      } else if (trimmed.startsWith("**") && trimmed.includes(":")) {
        // Bold label like **Skills:** value
        doc.setFontSize(9.5);
        doc.setFont("helvetica", "bold");
        const labelMatch = trimmed.match(/\*\*(.+?)\*\*:?\s*(.*)/);
        if (labelMatch) {
          doc.text(labelMatch[1] + ":", margin, y);
          doc.setFont("helvetica", "normal");
          const valueX = margin + doc.getTextWidth(labelMatch[1] + ": ");
          const splitVal = doc.splitTextToSize(labelMatch[2], maxWidth - valueX + margin);
          doc.text(splitVal, valueX, y);
          y += splitVal.length * 4.5;
        }

      } else {
        // Contact line or normal text
        doc.setFontSize(9.5);
        doc.setFont("helvetica", "normal");
        const splitText = doc.splitTextToSize(trimmed, maxWidth);
        doc.text(splitText, pageWidth / 2, y, { align: "center" });
        y += splitText.length * 4.5;
      }

      // New page if needed
      if (y > 277) {
        doc.addPage();
        y = margin;
      }
    });

    doc.save("rewritten_resume.pdf");
  }

  // ── Export DOCX ──
  els.btnExportDocx.addEventListener("click", async () => {
    if (!lastResult?.rewritten_resume) {
      showToast("No resume to export.", "warning");
      return;
    }
    try {
      await exportDOCX(lastResult.rewritten_resume);
      showToast("DOCX exported!", "success");
    } catch (err) {
      showToast("DOCX export failed: " + err.message, "error");
    }
  });

  async function exportDOCX(text) {
    const { Document, Packer, Paragraph, TextRun, HeadingLevel, 
            AlignmentType, BorderStyle } = window.docx;

    const lines = text.split("\n");
    const children = [];

    lines.forEach((line) => {
      const trimmed = line.trim();
      if (!trimmed) {
        children.push(new Paragraph({ text: "", spacing: { after: 60 } }));
        return;
      }

      if (trimmed.startsWith("# ")) {
        // Name
        children.push(new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { after: 80 },
          children: [new TextRun({
            text: trimmed.replace(/^# /, ""),
            bold: true,
            size: 36,
            font: "Calibri"
          })]
        }));

      } else if (trimmed.startsWith("## ")) {
        // Section header
        children.push(new Paragraph({
          spacing: { before: 200, after: 80 },
          border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: "666666" }},
          children: [new TextRun({
            text: trimmed.replace(/^## /, "").toUpperCase(),
            bold: true,
            size: 22,
            font: "Calibri",
            color: "1a1a2e"
          })]
        }));

      } else if (trimmed.startsWith("### ")) {
        // Job title / degree
        children.push(new Paragraph({
          spacing: { before: 100, after: 40 },
          children: [new TextRun({
            text: trimmed.replace(/^### /, ""),
            bold: true,
            size: 20,
            font: "Calibri"
          })]
        }));

      } else if (trimmed.startsWith("- ")) {
        // Bullet
        children.push(new Paragraph({
          bullet: { level: 0 },
          spacing: { after: 40 },
          children: [new TextRun({
            text: trimmed.replace(/^- /, ""),
            size: 18,
            font: "Calibri"
          })]
        }));

      } else if (trimmed.startsWith("**") && trimmed.includes(":")) {
        // Bold label: value
        const match = trimmed.match(/\*\*(.+?)\*\*:?\s*(.*)/);
        if (match) {
          children.push(new Paragraph({
            spacing: { after: 40 },
            children: [
              new TextRun({ text: match[1] + ": ", bold: true, size: 18, font: "Calibri" }),
              new TextRun({ text: match[2], size: 18, font: "Calibri" })
            ]
          }));
        }

      } else {
        // Contact line / normal text
        children.push(new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { after: 40 },
          children: [new TextRun({ text: trimmed, size: 18, font: "Calibri" })]
        }));
      }
    });

    const doc = new Document({
      sections: [{
        properties: {
          page: {
            margin: { top: 720, bottom: 720, left: 900, right: 900 }
          }
        },
        children: children
      }]
    });

    const blob = await Packer.toBlob(doc);
    saveAs(blob, "rewritten_resume.docx");
  }

  // ── History ──
  async function saveToHistory(result, jobDesc) {
    const data = await safeStorageGet(["history"]);
    const history = data.history || [];
    history.unshift({
      date: new Date().toISOString(),
      jobSnippet: jobDesc.substring(0, 120),
      score: result.score,
      rewrittenResume: result.rewritten_resume || "",
    });
    if (history.length > HISTORY_MAX) history.length = HISTORY_MAX;
    await safeStorageSet({ history });
  }

  async function loadHistory() {
    const data = await safeStorageGet(["history"]);
    const history = data.history || [];
    if (history.length === 0) {
      els.historyEmpty.classList.remove("hidden");
      els.historyList.classList.add("hidden");
      els.btnClearHistory.classList.add("hidden");
      return;
    }
    els.historyEmpty.classList.add("hidden");
    els.historyList.classList.remove("hidden");
    els.btnClearHistory.classList.remove("hidden");
    els.historyList.innerHTML = "";

    history.forEach((entry) => {
      const score = parseInt(entry.score) || 0;
      const scoreClass = score >= 75 ? "high" : score >= 50 ? "medium" : "low";
      const dateStr = new Date(entry.date).toLocaleDateString("en-US", {
        month: "short", day: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit",
      });

      // Build with DOM methods instead of innerHTML (XSS prevention)
      const item = document.createElement("div");
      item.className = "history-item";

      const scoreDiv = document.createElement("div");
      scoreDiv.className = `history-score ${scoreClass}`;
      scoreDiv.textContent = score;

      const infoDiv = document.createElement("div");
      infoDiv.className = "history-info";

      const snippetDiv = document.createElement("div");
      snippetDiv.className = "history-snippet";
      snippetDiv.textContent = entry.jobSnippet || "No description";

      const dateDiv = document.createElement("div");
      dateDiv.className = "history-date";
      dateDiv.textContent = dateStr;

      infoDiv.appendChild(snippetDiv);
      infoDiv.appendChild(dateDiv);

      const arrow = document.createElement("span");
      arrow.className = "history-arrow";
      arrow.textContent = "→";

      item.appendChild(scoreDiv);
      item.appendChild(infoDiv);
      item.appendChild(arrow);

      item.addEventListener("click", () => {
        lastResult = {
          score: entry.score,
          summary: "Loaded from history.",
          strengths: [],
          weaknesses: [],
          suggestions: [],
          missing_keywords: [],
          rewritten_resume: entry.rewrittenResume,
        };
        displayResults(lastResult);
        switchTab("results");
      });
      els.historyList.appendChild(item);
    });
  }

  els.btnClearHistory.addEventListener("click", () => {
    if (!confirm("Clear all analysis history? This cannot be undone.")) return;
    safeStorageSet({ history: [] }).then(() => {
      showToast("History cleared.", "info");
      loadHistory();
    });
  });

  // ── Restore Draft State on Popup Open ──
  async function restoreDrafts() {
    const data = await safeStorageGet([
      "draftJobDesc", "draftResumeText", "draftResumeFileName", "selectedProvider"
    ]);

    if (data.draftJobDesc) {
      els.jobDesc.value = data.draftJobDesc;
      els.charCount.textContent = data.draftJobDesc.length;
    }

    if (data.draftResumeText && data.draftResumeFileName) {
      resumeText = data.draftResumeText;
      resumeFileName = data.draftResumeFileName;
      els.fileName.textContent = data.draftResumeFileName;
      els.fileSize.textContent = formatBytes(new Blob([data.draftResumeText]).size);
      els.uploadArea.classList.add("hidden");
      els.fileInfo.classList.remove("hidden");
    }

    if (data.selectedProvider) {
      selectedProvider = data.selectedProvider;
      els.providerBtns.forEach((btn) => {
        btn.classList.toggle("active", btn.dataset.provider === selectedProvider);
      });
    }
  }

  // ── Init ──
  loadKeys();
  checkApiKey();
  restoreDrafts();
})();
