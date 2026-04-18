const Bonjour = require("bonjour-service").Bonjour;
const semver = require("semver");
const crypto = require("crypto");

const yauzl = require("yauzl");
const path = require("path");
const fs = require("fs");

const express = require("express");
const cors = require("cors");
const { text } = require("stream/consumers");

const app = express();
app.use(cors());

const instance = new Bonjour();
const bonjourId = `encore-library-${crypto.randomUUID()}`;

let zipManifest = {};
let fileList = {
  realsound: [],
  multiplex: [],
  mtv: [],
  midi: [],
};
let flatFileList = [];
let libraryInformation = {};

let libraryName = "EncoreLibrary.zip";
let port = 7827;

let audioFormats = ["wav", "mp3", "m4a"];
let videoFormats = ["mp4", "mkv", "webm", "avi"];
let midiFormats = ["mid", "kar"];

const supportedVersion = "1.0.0";

const logger = {
  info: (tag, msg) =>
    console.log(`[${new Date().toLocaleTimeString()}] [INFO] [${tag}] ${msg}`),
  warn: (tag, msg) =>
    console.warn(`[${new Date().toLocaleTimeString()}] [WARN] [${tag}] ${msg}`),
  error: (tag, msg) =>
    console.error(
      `[${new Date().toLocaleTimeString()}] [ERR ] [${tag}] ${msg}`,
    ),
  debug: (tag, msg) =>
    console.log(`[${new Date().toLocaleTimeString()}] [DBUG] [${tag}] ${msg}`),
};

// Source - https://stackoverflow.com/a/3710226
// Posted by Gumbo, modified by community. See post 'Timeline' for change history
// Retrieved 2026-04-18, License - CC BY-SA 4.0

function isJson(str) {
  try {
    JSON.parse(str);
  } catch (e) {
    return false;
  }
  return true;
}

app.get("/file", (req, res) => {
  if (!(req.query.path in zipManifest)) {
    return res.status(500).send("Invalid file!");
  }
  const entry = zipManifest[req.query.path];
  let fileName = path.basename(req.query.path);

  res.header("Content-Disposition", `attachment; filename="${fileName}"`);
  res.header("Content-Length", entry.uncompressedSize);

  yauzl.open(libraryName, { lazyEntries: true }, (err, zipfile) => {
    zipfile.openReadStream(entry, function (err, readStream) {
      if (err) throw err;
      readStream.pipe(res);
    });
  });
});

app.get("/info", (req, res) => {
  res.json(libraryInformation);
});

app.get("/songs", (req, res) => {
  res.json(fileList);
});

app.get("/files", (req, res) => {
  res.json(flatFileList);
});

yauzl.open(libraryName, { lazyEntries: true }, (err, zipfile) => {
  logger.info("LIBRARY", "Loading Library...");
  zipfile.readEntry();
  zipfile.on("entry", async (entry) => {
    if (!entry.fileName.endsWith("/")) {
      zipManifest[entry.fileName] = entry;
      let fileInfo = {
        name: entry.fileName,
        modDate: entry.getLastModDate(),
        crc32: entry.crc32,
      };
      flatFileList.push(fileInfo);
      if (!entry.fileName.includes("/")) {
        const baseFileName = path.basename(entry.fileName);
        const isRealSound =
          audioFormats.some((format) => baseFileName.includes(format)) ||
          baseFileName.includes(".lrc");
        const isMidi = midiFormats.some((format) =>
          baseFileName.includes(format),
        );
        const isMtv = videoFormats.some((format) =>
          baseFileName.includes(format),
        );
        const isMultiplex = baseFileName.includes(".multiplexed.");
        if (isRealSound && isMultiplex && isMtv) {
          fileList.mtv.push(fileInfo);
        } else if (isRealSound && isMtv) {
          fileList.mtv.push(fileInfo);
        } else if (isMtv) {
          fileList.mtv.push(fileInfo);
        } else if (isRealSound && isMultiplex) {
          fileList.multiplex.push(fileInfo);
        } else if (isRealSound) {
          fileList.realsound.push(fileInfo);
        } else if (isMidi) {
          fileList.midi.push(fileInfo);
        }
      }
    }
    if (entry.fileName == "manifest.json") {
      zipfile.openReadStream(entry, function (err, readStream) {
        if (err) throw err;
        const writable = fs.createWriteStream("manifest.json");
        readStream.on("end", function () {
          fs.readFile("manifest.json", "utf-8", (err, data) => {
            if (!isJson(data)) {
              logger.error("LIBRARY", "Not a valid manifest!");
              return;
            }
            libraryInformation = JSON.parse(data);
            logger.info(
              "LIBRARY",
              `Loaded library ${libraryInformation.title}:`,
            );
            logger.info("LIBRARY", `${libraryInformation.description}`);
            logger.info(
              "LIBRARY",
              `Encore Library version: ${libraryInformation.compatibleWith}`,
            );
            logger.info(
              "LIBRARY",
              `Is compatible? ${semver.satisfies(libraryInformation.compatibleWith, supportedVersion)}`,
            );
          });
        });
        readStream.pipe(writable);
      });
    }
    zipfile.readEntry();
  });
  zipfile.on("end", () => {
    zipfile.close();
    instance.publish({
      name: bonjourId,
      type: "encore-server",
      port: port,
    });
    instance.find({ type: "encore-server" }, function (service) {
      if (service.name == bonjourId) {
        logger.info("SERVER", "Server is now discoverable");
      }
    });
    app.listen(port, () => {
      logger.info("SERVER", `Listening at port ${port}`);
    });
  });
});
