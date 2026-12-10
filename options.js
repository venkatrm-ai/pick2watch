"use strict";

const apiKeyInput = document.querySelector("#api-key");
const saveButton = document.querySelector("#save");
const status = document.querySelector("#status");

async function loadSavedState() {
  const { omdbApiKey = "" } = await chrome.storage.local.get("omdbApiKey");
  if (omdbApiKey) {
    apiKeyInput.placeholder = "API key is saved — enter a new value to replace it";
  }
}

saveButton.addEventListener("click", async () => {
  const key = apiKeyInput.value.trim();
  if (!key) {
    status.textContent = "Enter an API key before saving.";
    return;
  }

  await chrome.storage.local.set({ omdbApiKey: key });
  apiKeyInput.value = "";
  apiKeyInput.placeholder = "API key is saved — enter a new value to replace it";
  status.textContent = "API key saved. Refresh Netflix to load ratings.";
});

loadSavedState();
