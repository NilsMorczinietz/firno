# Generates public/brouter/firno-winter.brf from the BRouter profile hiking-mountain.brf:
#   curl -s https://brouter.de/brouter/profiles2/hiking-mountain.brf -o /tmp/hm.brf
#   python3 scripts/make_winter_profile.py /tmp/hm.brf public/brouter/firno-winter.brf
import sys,re
src=open(sys.argv[1]).read()
def rep(a,b):
    global src
    assert src.count(a)==1,(a,src.count(a)); src=src.replace(a,b)
rep("assign  SAC_K2 0.6","assign  SAC_K2 1.2") if "assign  SAC_K2 0.6" in src else None
rep("  if    ( and highway= not route=ferry )  then 100000",
    "  if    ( and highway= not route=ferry )  then ( if piste:type=skitour|hiking|unknown|sled then 1.0 else 100000 )")
rep("""assign rawcostfactor2
""","""assign rawcostfactor2w
""")
rep("""assign noise_penalty""","""# firno-winter: prefer ways that are tracked/cleared in winter; avoid summer trails, pistes and cross-country tracks
assign winterfactor
  # OSM tags winter hiking trails piste:type=hike; BRouter's lookup table only knows "hiking", so they arrive as
  # "unknown" (by far the most common unlisted value; connection/playground/ice_skate are rare and short)
  if piste:type=skitour|hiking|unknown       then 1.0
  else if piste:type=sled                    then 1.3
  else if piste:type=downhill                then 8.0
  else if piste:type=nordic                  then 4.0
  else if highway=residential|living_street|service|unclassified|tertiary then 1.0
  else if highway=track then ( if tracktype=grade1|grade2 then 1.1 else 1.4 )
  else if highway=path|footway|bridleway then 1.8
  else 1.3

assign rawcostfactor2 multiply rawcostfactor2w winterfactor

assign noise_penalty""")
src="# firno-winter – derived from hiking-mountain (BRouter, poutnikl), winter adjustments by firno.de\n"+src
open(sys.argv[2],'w').write(src)
