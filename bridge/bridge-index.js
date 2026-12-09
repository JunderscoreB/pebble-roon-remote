/*
 * Pebble Roon Remote Bridge
 * Copyright (c) 2026 J_B
 *
 * Released under the MIT License.
 *
 * AI Disclosure: Portions of this file were generated and optimized with the assistance of generative AI.
 * Co-Authored-By: Google Gemini <noreply@google.com>
 */

var RoonApi          = require("node-roon-api"),
RoonApiStatus    = require("node-roon-api-status"),
RoonApiTransport = require("node-roon-api-transport"),
express          = require("express"),
fs               = require("fs"),
http             = require("http"),
https            = require("https"),
app              = express();

// Lightweight CORS headers for strict WebView/PebbleKit JS runtimes (e.g., Gravel)
app.use((req, res, next) => {
    res.header("Access-Control-Allow-Origin", "*");
    res.header("Access-Control-Allow-Methods", "GET, OPTIONS");
    res.header("Access-Control-Allow-Headers", "Cache-Control, Content-Type");
    if (req.method === "OPTIONS") {
        return res.sendStatus(204);
    }
    next();
});

var core;
var zones = {};
var current_zone_id = null;

// ---------------------------------------------------------
// ZONE SORTING & SELECTION LOGIC
// ---------------------------------------------------------
function getSortedZones() {
    return Object.values(zones).sort((a, b) => {
        var nameA = (a.display_name || "").toLowerCase();
        var nameB = (b.display_name || "").toLowerCase();
        return nameA.localeCompare(nameB);
    });
}

function selectPlayingOrFirstZone(forcePlaying) {
    var sorted = getSortedZones();
    if (sorted.length === 0) {
        current_zone_id = null;
        return;
    }

    // Filter all zones that are currently actively playing (already sorted alphabetically)
    var playingZones = sorted.filter(z => z.state === "playing");

    if (forcePlaying) {
        if (playingZones.length > 0) {
            current_zone_id = playingZones[0].zone_id;
            console.log("-> Jumped to active playing zone: " + playingZones[0].display_name);
            return;
        }
        // Nothing is playing: keep current zone if still valid, otherwise fall back to first alphabetically
        if (current_zone_id && zones[current_zone_id]) {
            return;
        }
        current_zone_id = sorted[0].zone_id;
        console.log("-> Defaulted to first alphabetical zone: " + sorted[0].display_name);
        return;
    }

    // Prevent the bridge from hijacking the remote during normal polling if the current zone is valid
    if (current_zone_id && zones[current_zone_id]) {
        return;
    }

    if (playingZones.length > 0) {
        // Default to the first playing zone in alphabetical order
        current_zone_id = playingZones[0].zone_id;
        console.log("-> Jumped to active playing zone: " + playingZones[0].display_name);
    } else {
        // If nothing is playing and no zone is selected, choose the first alphabetically
        current_zone_id = sorted[0].zone_id;
        console.log("-> Defaulted to first alphabetical zone: " + sorted[0].display_name);
    }
}

// ---------------------------------------------------------
// ROON CORE PAIRING
// ---------------------------------------------------------
var roon = new RoonApi({
    extension_id:        'com.junderscoreb.pebble.remote',
    display_name:        "Pebble Roon Remote",
    display_version:     "2.0.0",
    publisher:           "J_B",
    email:               "dev@example.com",
    log_level:           "none",

    core_paired: function(core_) {
        core = core_;
        console.log("-> Paired with Roon Core:", core.display_name);

        var transport = core.services.RoonApiTransport;
        transport.subscribe_zones((response, msg) => {
            if (response == "Subscribed") {
                zones = msg.zones.reduce((map, z) => { map[z.zone_id] = z; return map; }, {});
                if (!current_zone_id && msg.zones.length > 0) {
                    selectPlayingOrFirstZone();
                }
            } else if (response == "Changed") {
                if (msg.zones_added) {
                    msg.zones_added.forEach(z => zones[z.zone_id] = z);
                }
                if (msg.zones_removed) {
                    msg.zones_removed.forEach(z => delete zones[z.zone_id]);
                }
                if (msg.zones_changed) {
                    msg.zones_changed.forEach(z => {
                        if (zones[z.zone_id]) {
                            // Deep merge partial updates to prevent destroying states and outputs
                            for (var prop in z) {
                                zones[z.zone_id][prop] = z[prop];
                            }
                        } else {
                            zones[z.zone_id] = z;
                        }
                    });
                }
                if (msg.outputs_changed) {
                    msg.outputs_changed.forEach(o => {
                        for (var zid in zones) {
                            var zone = zones[zid];
                            if (zone.outputs) {
                                var idx = zone.outputs.findIndex(out => out.output_id === o.output_id);
                                if (idx !== -1) {
                                    for (var prop in o) {
                                        zone.outputs[idx][prop] = o[prop];
                                    }
                                }
                            }
                        }
                    });
                }
            }
        });
    },
    core_unpaired: function(core_) {
        console.log("-! Core Unpaired");
        core = undefined;
        zones = {};
    }
});

var svc_status = new RoonApiStatus(roon);
roon.init_services({
    required_services: [ RoonApiTransport ],
    provided_services: [ svc_status ]
});

svc_status.set_status("Extension enabled", false);

// ---------------------------------------------------------
// DISCOVERY LOGIC (UDP vs Direct WebSocket)
// ---------------------------------------------------------
if (process.env.ROON_CORE_IP) {
    console.log("Connecting directly to Roon Core at " + process.env.ROON_CORE_IP);
    roon.ws_connect({ host: process.env.ROON_CORE_IP, port: 9330 });
} else {
    console.log("Starting UDP Discovery...");
    roon.start_discovery();
}

// ---------------------------------------------------------
// STATUS BUILDER
// ---------------------------------------------------------
function getZone() {
    if (!core) return null;
    if (!current_zone_id || !zones[current_zone_id]) {
        selectPlayingOrFirstZone();
    }
    return zones[current_zone_id];
}

function buildStatus() {
    var z = getZone();
    if (!z) return { zone: "Searching...", track: "No Core", artist: "Is the extension enabled?", is_playing: false };

    var line1 = "Unknown";
    var line2 = "";
    if (z.now_playing && z.now_playing.three_line) {
        line1 = z.now_playing.three_line.line1 || "No Track";
        line2 = z.now_playing.three_line.line2 || "";
    }

    var vol_val = 0;
    var is_fixed = true;

    // Calculate group average for all non-fixed endpoints
    if (z.outputs && z.outputs.length > 0) {
        var valid_outputs = z.outputs.filter(o => o.volume && o.volume.type !== 'fixed');

        if (valid_outputs.length > 0) {
            is_fixed = false;
            var total = valid_outputs.reduce((sum, o) => sum + (o.volume.value || 0), 0);
            vol_val = Math.round(total / valid_outputs.length);
        }
    }

    return {
        zone: z.display_name || "Unknown",
        track: line1,
        artist: line2,
        is_playing: z.state === "playing",
        volume: vol_val,
        is_fixed_volume: is_fixed
    };
}

// ---------------------------------------------------------
// EXPRESS API ROUTES
// ---------------------------------------------------------
app.get('/status', (req, res) => {
    res.json(buildStatus());
});

app.get('/launch', (req, res) => {
    selectPlayingOrFirstZone(true);
    res.json(buildStatus());
});

app.get('/playpause', (req, res) => {
    if (core && getZone()) core.services.RoonApiTransport.control(getZone(), "playpause");
    res.json(buildStatus());
});

app.get('/pause_all', (req, res) => {
    console.log("\n[Command] Executing Pause All Zones");

    if (core) {
        var transport = core.services.RoonApiTransport;
        var staggerDelay = 0;

        Object.values(zones).forEach(zone => {
            setTimeout(() => {
                console.log(" -> Pausing: " + zone.display_name);
                transport.control(zone, "pause");
            }, staggerDelay);
            staggerDelay += 50;
        });

        setTimeout(() => {
            res.json(buildStatus());
        }, staggerDelay + 250);

    } else {
        console.log("[Error] No Core connected during pause_all attempt.");
        res.json(buildStatus());
    }
});

app.get('/next', (req, res) => {
    if (core && getZone()) core.services.RoonApiTransport.control(getZone(), "next");
    res.json(buildStatus());
});

app.get('/previous', (req, res) => {
    if (core && getZone()) core.services.RoonApiTransport.control(getZone(), "previous");
    res.json(buildStatus());
});

app.get('/vol_up', (req, res) => {
    var z = getZone();
    if (core && z && z.outputs && z.outputs.length > 0) {
        var valid_outputs = z.outputs.filter(o => o.volume && o.volume.type !== 'fixed');

        if (valid_outputs.length === 0) {
            return res.json(buildStatus());
        }

        var completed = 0;
        valid_outputs.forEach(output => {
            core.services.RoonApiTransport.change_volume(output, "relative_step", 1, function(error) {
                completed++;
                if (completed === valid_outputs.length) {
                    res.json(buildStatus());
                }
            });
        });
    } else {
        res.json(buildStatus());
    }
});

app.get('/vol_down', (req, res) => {
    var z = getZone();
    if (core && z && z.outputs && z.outputs.length > 0) {
        var valid_outputs = z.outputs.filter(o => o.volume && o.volume.type !== 'fixed');

        if (valid_outputs.length === 0) {
            return res.json(buildStatus());
        }

        var completed = 0;
        valid_outputs.forEach(output => {
            core.services.RoonApiTransport.change_volume(output, "relative_step", -1, function(error) {
                completed++;
                if (completed === valid_outputs.length) {
                    res.json(buildStatus());
                }
            });
        });
    } else {
        res.json(buildStatus());
    }
});

app.get('/next_zone', (req, res) => {
    var sorted = getSortedZones();
    if (sorted.length > 0) {
        var idx = sorted.findIndex(z => z.zone_id === current_zone_id);
        var nextIdx = (idx === -1) ? 0 : (idx + 1) % sorted.length;
        current_zone_id = sorted[nextIdx].zone_id;
    }
    res.json(buildStatus());
});

app.get('/prev_zone', (req, res) => {
    var sorted = getSortedZones();
    if (sorted.length > 0) {
        var idx = sorted.findIndex(z => z.zone_id === current_zone_id);
        var prevIdx = (idx === -1) ? 0 : (idx - 1 + sorted.length) % sorted.length;
        current_zone_id = sorted[prevIdx].zone_id;
    }
    res.json(buildStatus());
});

// ---------------------------------------------------------
// SERVER STARTUP (HTTP / OPTIONAL NATIVE HTTPS)
// ---------------------------------------------------------
var parsedPort = parseInt(process.env.PORT, 10);
var PORT = (!isNaN(parsedPort) && parsedPort > 0 && parsedPort <= 65535) ? parsedPort : 3000;

var sslCertPath = (process.env.SSL_CERT_PATH || "").trim();
var sslKeyPath  = (process.env.SSL_KEY_PATH || "").trim();
var sslCaPath   = (process.env.SSL_CA_PATH || "").trim();

if (sslCertPath || sslKeyPath) {
    if (!sslCertPath || !sslKeyPath) {
        console.error("[Error] Both SSL_CERT_PATH and SSL_KEY_PATH must be set to enable HTTPS.");
        process.exit(1);
    }
    try {
        var sslOptions = {
            cert: fs.readFileSync(sslCertPath),
            key: fs.readFileSync(sslKeyPath)
        };
        if (sslCaPath) {
            sslOptions.ca = fs.readFileSync(sslCaPath);
        }
        https.createServer(sslOptions, app).listen(PORT, () => {
            console.log('Pebble Bridge running over HTTPS on Port ' + PORT);
        });
    } catch (err) {
        console.error("[Error] Failed to load TLS certificate/key:", err.message);
        process.exit(1);
    }
} else {
    http.createServer(app).listen(PORT, () => {
        console.log('Pebble Bridge running on Port ' + PORT);
    });
}
