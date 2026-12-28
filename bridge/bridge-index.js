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

var ROON_CORE_IP = (process.env.ROON_CORE_IP || "").trim();
var RECONNECT_MIN_DELAY = 5000;
var RECONNECT_MAX_DELAY = 30000;
var DISCOVERY_WATCHDOG_INTERVAL = 30000;
var CONNECT_HANDSHAKE_TIMEOUT = 15000;
var SOOD_CORE_SERVICE_ID = "00720724-5143-4a9b-abac-0e50cba674bb";

var ws_reconnect_timer = null;
var ws_handshake_timer = null;
var ws_reconnect_delay = RECONNECT_MIN_DELAY;
var ws_current_moo = null;
var discovery_retry_timer = null;
var discovery_conn_started_at = new WeakMap();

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
// ROON CORE CONNECTION & RECOVERY HELPERS
// ---------------------------------------------------------
function clearDirectTimers() {
    if (ws_reconnect_timer) {
        clearTimeout(ws_reconnect_timer);
        ws_reconnect_timer = null;
    }
    if (ws_handshake_timer) {
        clearTimeout(ws_handshake_timer);
        ws_handshake_timer = null;
    }
}

function clearDiscoveryRetryTimer() {
    if (discovery_retry_timer) {
        clearTimeout(discovery_retry_timer);
        discovery_retry_timer = null;
    }
}

function isConnOpen(moo) {
    return !!(moo && moo.transport && moo.transport._isonopencalled &&
              moo.transport.ws && moo.transport.ws.readyState === 1);
}

function isConnClosedOrClosing(moo) {
    return !moo || !moo.transport || !moo.transport.ws ||
           moo.transport.ws.readyState >= 2;
}

function scheduleDirectReconnect(reason) {
    if (!ROON_CORE_IP || core || ws_reconnect_timer) return;
    var delay = ws_reconnect_delay;
    ws_reconnect_delay = Math.min(ws_reconnect_delay * 2, RECONNECT_MAX_DELAY);
    console.log("-> Scheduling Roon Core reconnect in " + (delay / 1000) + "s" + (reason ? " (" + reason + ")" : ""));
    ws_reconnect_timer = setTimeout(() => {
        ws_reconnect_timer = null;
        if (!core) {
            connectDirect();
        }
    }, delay);
}

function connectDirect() {
    clearDirectTimers();
    if (ws_current_moo) {
        var oldMoo = ws_current_moo;
        ws_current_moo = null;
        try { oldMoo.transport.close(); } catch (e) {}
    }

    console.log("Connecting directly to Roon Core at " + ROON_CORE_IP + ":9330");
    var moo;
    moo = roon.ws_connect({
        host: ROON_CORE_IP,
        port: 9330,
        onclose: () => {
            if (ws_current_moo === moo) {
                ws_current_moo = null;
                clearDirectTimers();
            }
            scheduleDirectReconnect("connection closed");
        },
        onerror: () => {
            if (ws_current_moo === moo) {
                ws_current_moo = null;
                clearDirectTimers();
                try { moo.transport.close(); } catch (e) {}
            }
            scheduleDirectReconnect("connection error");
        }
    });
    ws_current_moo = moo;

    // Guard against hanging TCP handshakes (e.g., powered-off host dropping packets)
    ws_handshake_timer = setTimeout(() => {
        ws_handshake_timer = null;
        if (ws_current_moo === moo && !core && !isConnOpen(moo)) {
            console.log("-! Roon Core WebSocket handshake timed out");
            ws_current_moo = null;
            try { moo.transport.close(); } catch (e) {}
            scheduleDirectReconnect("handshake timeout");
        }
    }, CONNECT_HANDSHAKE_TIMEOUT);
}

function triggerDiscoveryQuery() {
    if (!roon || !roon._sood) return;
    try {
        roon._sood.query({ query_service_id: SOOD_CORE_SERVICE_ID });
    } catch (e) {}
}

function scheduleDiscoveryRetry(delayMs) {
    if (ROON_CORE_IP || core || discovery_retry_timer) return;
    discovery_retry_timer = setTimeout(() => {
        discovery_retry_timer = null;
        if (!core) {
            if (roon) roon.scan_count = -1;
            pruneStaleDiscoveryConns();
            triggerDiscoveryQuery();
        }
    }, delayMs || RECONNECT_MIN_DELAY);
}

function pruneStaleDiscoveryConns() {
    if (!roon || !roon._sood_conns) return;
    var now = Date.now();
    Object.keys(roon._sood_conns).forEach(uid => {
        var conn = roon._sood_conns[uid];
        if (isConnOpen(conn)) return;

        if (!discovery_conn_started_at.has(conn)) {
            discovery_conn_started_at.set(conn, now);
        }
        var age = now - discovery_conn_started_at.get(conn);

        // Work around node-roon-api skipping onclose when a WebSocket fails before onopen
        if (isConnClosedOrClosing(conn) || age > CONNECT_HANDSHAKE_TIMEOUT) {
            console.log("-! Clearing stale discovery connection: " + uid);
            delete roon._sood_conns[uid];
            try { if (conn && conn.transport) conn.transport.close(); } catch (e) {}
        }
    });
}

// ---------------------------------------------------------
// ROON CORE PAIRING
// ---------------------------------------------------------
var roon = new RoonApi({
    extension_id:        'com.junderscoreb.pebble.remote',
    display_name:        "Pebble Roon Remote",
    display_version:     "2.1.0",
    publisher:           "J_B",
    email:               "dev@example.com",
    log_level:           "none",

    core_paired: function(core_) {
        core = core_;
        ws_reconnect_delay = RECONNECT_MIN_DELAY;
        clearDirectTimers();
        clearDiscoveryRetryTimer();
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
                    // node-roon-api-transport sends string zone IDs in zones_removed
                    msg.zones_removed.forEach(z => {
                        var zid = (typeof z === "string") ? z : (z && z.zone_id);
                        if (zid) {
                            delete zones[zid];
                            if (current_zone_id === zid) {
                                current_zone_id = null;
                            }
                        }
                    });
                }
                if (msg.zones_changed) {
                    // Roon sends full zone objects; replace to avoid keeping stale now_playing/outputs
                    msg.zones_changed.forEach(z => {
                        if (z && z.zone_id) {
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
        current_zone_id = null;

        if (ROON_CORE_IP) {
            scheduleDirectReconnect("core unpaired");
        } else {
            if (roon) roon.scan_count = -1;
            scheduleDiscoveryRetry(RECONNECT_MIN_DELAY);
        }
    },
    moo_onerror: function(moo) {
        // node-roon-api does not invoke onclose if a WebSocket errors before onopen,
        // leaving a permanent stale entry in _sood_conns that blocks rediscovery.
        if (!ROON_CORE_IP && roon && roon._sood_conns && moo && !isConnOpen(moo)) {
            Object.keys(roon._sood_conns).forEach(uid => {
                if (roon._sood_conns[uid] === moo) {
                    console.log("-! Clearing failed discovery connection: " + uid);
                    delete roon._sood_conns[uid];
                }
            });
            try { if (moo.transport) moo.transport.close(); } catch (e) {}
            scheduleDiscoveryRetry(RECONNECT_MIN_DELAY);
        }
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
if (ROON_CORE_IP) {
    connectDirect();
} else {
    console.log("Starting UDP Discovery...");
    roon.start_discovery();
    setInterval(() => {
        if (!core) {
            pruneStaleDiscoveryConns();
            if (roon && roon._sood) {
                try { roon._sood.initsocket(); } catch (e) {}
            }
            triggerDiscoveryQuery();
        }
    }, DISCOVERY_WATCHDOG_INTERVAL);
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

function getControllableOutputs(z) {
    if (!z || !z.outputs || z.outputs.length === 0) return [];
    return z.outputs.filter(o => o.volume && o.volume.type !== 'fixed');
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
    var valid_outputs = getControllableOutputs(z);
    if (valid_outputs.length > 0) {
        is_fixed = false;
        var numeric_outputs = valid_outputs.filter(o => typeof o.volume.value === 'number');
        if (numeric_outputs.length === 0) {
            // Incremental-only group/output (no reported numeric value)
            vol_val = -1;
        } else {
            var volumeTypes = new Set(numeric_outputs.map(o => o.volume.type || 'number'));
            if (volumeTypes.size > 1) {
                // Mixed scales (e.g., dB + number): normalize each endpoint to 0..100% before averaging
                var pctTotal = numeric_outputs.reduce((sum, o) => {
                    var min = (typeof o.volume.min === 'number') ? o.volume.min : 0;
                    var max = (typeof o.volume.max === 'number') ? o.volume.max : 100;
                    var pct = (max > min) ? ((o.volume.value - min) / (max - min)) * 100 : o.volume.value;
                    return sum + Math.max(0, Math.min(100, pct));
                }, 0);
                vol_val = Math.round(pctTotal / numeric_outputs.length);
            } else {
                var total = numeric_outputs.reduce((sum, o) => sum + o.volume.value, 0);
                vol_val = Math.round(total / numeric_outputs.length);
            }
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

function adjustVolume(delta, res) {
    var z = getZone();
    if (core && z) {
        var valid_outputs = getControllableOutputs(z);
        if (valid_outputs.length === 0) {
            return res.json(buildStatus());
        }

        var completed = 0;
        valid_outputs.forEach(output => {
            var how = (output.volume.type === 'incremental') ? "relative" : "relative_step";
            core.services.RoonApiTransport.change_volume(output, how, delta, function(error) {
                completed++;
                if (completed === valid_outputs.length) {
                    res.json(buildStatus());
                }
            });
        });
    } else {
        res.json(buildStatus());
    }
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
    var z = getZone();
    if (core && z) core.services.RoonApiTransport.control(z, "playpause");
    res.json(buildStatus());
});

app.get('/pause', (req, res) => {
    var z = getZone();
    if (core && z) core.services.RoonApiTransport.control(z, "pause");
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
    adjustVolume(1, res);
});

app.get('/vol_down', (req, res) => {
    adjustVolume(-1, res);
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
