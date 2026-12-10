"use strict";

const OMDB_ENDPOINT = "https://www.omdbapi.com/";

async function lookupOmdb(request) {
  try {
    if (!request?.title || typeof request.title !== "string") {
      return { ok: false, error: "OMDb lookup received no valid title." };
    }

    const { omdbApiKey = "" } = await chrome.storage.local.get("omdbApiKey");
    if (typeof omdbApiKey !== "string" || !omdbApiKey.trim()) {
      return { ok: false, error: "OMDb API key is not configured." };
    }

    const url = new URL(OMDB_ENDPOINT);
    url.searchParams.set("apikey", omdbApiKey.trim());
    url.searchParams.set("t", request.title);
    url.searchParams.set("r", "json");
    if (request.year) url.searchParams.set("y", request.year);
    if (request.typeHint) url.searchParams.set("type", request.typeHint);

    const response = await fetch(url, { method: "GET", cache: "no-store" });
    if (!response.ok) {
      return { ok: false, error: `OMDb HTTP error ${response.status}.` };
    }

    const data = await response.json();
    if (data.Response !== "True") {
      return { ok: false, error: data.Error || "OMDb did not find a result." };
    }

    return {
      ok: true,
      result: {
        title: data.Title || "",
        year: data.Year || "",
        type: data.Type || "",
        imdbId: data.imdbID || "",
        imdbRating: data.imdbRating || "N/A",
        genre: data.Genre || "N/A",
        runtime: data.Runtime || "N/A",
        imdbVotes: data.imdbVotes || "N/A",
        ratings: Array.isArray(data.Ratings) ? data.Ratings.map((rating) => ({
          source: rating.Source || "",
          value: rating.Value || ""
        })) : []
      }
    };
  } catch (error) {
    return { ok: false, error: `OMDb network error: ${error.message}` };
  }
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "omdb-lookups") return;

  port.onMessage.addListener((message) => {
    if (message?.type !== "lookupOmdb" || !message.requestId) return;
    lookupOmdb(message)
      .then((response) => port.postMessage({ requestId: message.requestId, response }))
      .catch((error) => port.postMessage({
        requestId: message.requestId,
        response: { ok: false, error: `OMDb service-worker error: ${error.message}` }
      }));
  });
});

console.log("[Pick2Watch] OMDb service worker ready");
