"""Build a synthetic park mission package for TAK Data Sync."""

import json
import sys
from datetime import datetime, timedelta
from io import BytesIO
from uuid import UUID, uuid5
from xml.etree import ElementTree as ET
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


def write_package(mission, stream):
    namespace = UUID(mission["guid"])
    now = datetime.fromisoformat(mission["seed"]["timestamp"])
    time = now.isoformat(timespec="milliseconds").replace("+00:00", "Z")
    stale = (now + timedelta(days=7)).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    manifest = ET.Element("MissionPackageManifest", version="2")
    config = ET.SubElement(manifest, "Configuration")
    for name, value in (("name", mission["name"]), ("uid", str(uuid5(namespace, "package")))):
        ET.SubElement(config, "Parameter", name=name, value=value)
    contents = ET.SubElement(manifest, "Contents")

    with ZipFile(stream, "w", ZIP_DEFLATED) as archive:
        def event(item_id, kind, label, latitude, longitude):
            uid = str(uuid5(namespace, item_id))
            root = ET.Element("event", version="2.0", uid=uid, type=kind, how="h-g-i-g-o",
                              time=time, start=time, stale=stale)
            ET.SubElement(root, "point", lat=str(latitude), lon=str(longitude),
                          hae="9999999", ce="9999999", le="9999999")
            detail = ET.SubElement(root, "detail")
            ET.SubElement(detail, "contact", callsign=label)
            path = f"{uid}/{uid}.cot"
            content = ET.SubElement(contents, "Content", ignore="false", zipEntry=path)
            ET.SubElement(content, "Parameter", name="uid", value=uid)
            return root, detail, path

        latitude, longitude = mission["seed"]["center"]
        points = [
            (name, round(latitude + lat_offset, 6), round(longitude + lon_offset, 6))
            for name, (lat_offset, lon_offset) in zip(
                mission["seed"]["markers"], ((0, 0), (0.002, 0.001), (0.003, 0.003)), strict=True
            )
        ]
        for index, (name, lat, lon) in enumerate(points):
            marker, detail, path = event(f"marker-{index}", "a-u-G", name, lat, lon)
            ET.SubElement(detail, "remarks").text = "Synthetic exercise point."
            archive.writestr(ZipInfo(path), ET.tostring(marker, encoding="utf-8"), ZIP_DEFLATED)

        route, detail, path = event("route", "b-m-r", mission["seed"]["route"], latitude, longitude)
        for index, (name, lat, lon) in enumerate(points):
            ET.SubElement(detail, "link", uid=str(uuid5(namespace, f"route-point-{index}")),
                          type="b-m-p-w", relation="c", callsign=name,
                          point=f"{lat},{lon},9999999")
        ET.SubElement(detail, "link_attr", color="-16776961", stroke="3",
                      type="On Foot", direction="Infil", routetype="Primary",
                      method="Walking", order="Ascending", planningmethod="Infil", prefix="CP")
        archive.writestr(ZipInfo(path), ET.tostring(route, encoding="utf-8"), ZIP_DEFLATED)
        archive.writestr(ZipInfo("MANIFEST/manifest.xml"), ET.tostring(manifest, encoding="utf-8"), ZIP_DEFLATED)


if __name__ == "__main__":
    mission = json.load(sys.stdin)
    package = BytesIO()
    write_package(mission, package)
    # Attach a standard ATAK package so the client can import the map objects from Data Sync.
    upload = BytesIO()
    with ZipFile(upload, "w", ZIP_DEFLATED) as archive:
        archive.writestr(ZipInfo(f"contents/{mission['name']}-map.zip"), package.getvalue(), ZIP_DEFLATED)
    sys.stdout.buffer.write(upload.getvalue())
