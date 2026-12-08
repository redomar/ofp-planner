"""Test: PMDG 777 data / CDU decoding and the mapping onto OFP Tower fields (no sim needed)."""
import ctypes, os, sys
HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, HERE)
import pmdg777 as P

fails = []
def check(name, cond, got=None):
    print(("ok   " if cond else "FAIL ") + name + ("" if cond else f"   got {got}"))
    if not cond:
        fails.append(name)

# Layout sanity: a few offsets follow natural alignment
check("struct size 684 (natural alignment)", ctypes.sizeof(P.Data) == 684, ctypes.sizeof(P.Data))
check("MCP_IASMach 4-byte aligned", P.Data.MCP_IASMach.offset % 4 == 0)
check("MCP_Heading 2-byte aligned", P.Data.MCP_Heading.offset % 2 == 0)

s = P.Data()
s.BRAKES_ParkingBrakeLeverOn = True
s.SIGNS_SeatBeltsSelector = 1          # AUTO
s.SIGNS_NoSmokingSelector = 2          # ON
s.LTS_EmerLightsSelector = 1           # ARMED
s.LTS_Beacon_Sw_ON = True
s.DOOR_state[0] = 0                    # 1L open
s.DOOR_state[1] = 1
s.DOOR_state[2] = 2                    # closed + armed
s.DOOR_state[3] = 4                    # opening
s.FMC_flightNumber = b"SVA331"
s.FMC_CruiseAlt = 37000
s.FMC_V1, s.FMC_VR, s.FMC_V2 = 152, 158, 164
s.FMC_ThrustLimitMode = 10             # D-TO
s.FMC_DistanceToTOD = -1.0
s.FMC_DistanceToDest = 1234.5
s.FCTL_Flaps_Lever = 3                 # 15
s.FUEL_QtyLeft, s.FUEL_QtyRight, s.FUEL_QtyCenter = 10000.0, 10000.0, 0.0
d = P.data_dict(bytes(s))
rec = P.apply({"pressAlt": 0}, d)
check("park brake", rec["parkBrake"] is True, rec["parkBrake"])
check("seatbelts AUTO with flaps out = on", rec["seatbelts"] is True, rec["seatbelts"])
check("no smoking on", rec["noSmoking"] == "on", rec["noSmoking"])
check("emer lights arm", rec["emerExitLt"] == "arm", rec["emerExitLt"])
check("beacon", rec["beacon"] is True)
check("doors 1L open, 1R closed, 2L armed, 2R opening", rec["doors"] == [100.0, 0.0, 0.0, 50.0], rec["doors"])
pm = rec["pmdg"]
check("flight number", pm["flt"] == "SVA331", pm["flt"])
check("V speeds", (pm["v1"], pm["vr"], pm["v2"]) == (152, 158, 164), pm)
check("thrust limit D-TO", pm["thrLim"] == "D-TO", pm["thrLim"])
check("TOD n/a -> None, dest 1234.5", pm["todNm"] is None and pm["destNm"] == 1234.5, pm)
check("flaps 15", pm["flaps"] == 15, pm["flaps"])
check("fuel 20000 lb = 9072 kg", pm["fuelKg"] == 9072, pm["fuelKg"])
s.FCTL_Flaps_Lever = 0
rec = P.apply({"pressAlt": 35000}, P.data_dict(bytes(s)))
check("seatbelts AUTO clean at FL350 = off", rec["seatbelts"] is False, rec["seatbelts"])

# CDU: cells are [column][row], 3 bytes each, then Powered
raw = bytearray(P.CDU_SIZE)
def put(col, row, text, colour=0, flags=0):
    for i, ch in enumerate(text):
        o = ((col + i) * P.CDU_ROWS + row) * 3
        raw[o], raw[o + 1], raw[o + 2] = ord(ch) if isinstance(ch, str) else ch, colour, flags
put(8, 0, "ACT RTE 1")
put(0, 1, "ORIGIN", flags=1)
put(0, 2, "OEJN", colour=1)
put(20, 2, "WSSS", colour=1)
put(0, 12, [0xA1] + [ord(c) for c in "INDEX"])
raw[-1] = 1
powered, rows = P.cdu_rows(bytes(raw))
check("powered", powered)
check("title row", rows[0] == "        lwACT RTE 1", rows[0])
check("small header row", rows[1] == "swORIGIN", rows[1])
check("cyan values both ends", rows[2] == "lcOEJN                WSSS", rows[2])
check("left arrow becomes <", rows[12] == "lw<INDEX", rows[12])
check("title read", P.cdu_title(rows) == "ACT RTE 1", P.cdu_title(rows))

print("\nALL OK" if not fails else f"\nFAILED: {fails}")
sys.exit(1 if fails else 0)
