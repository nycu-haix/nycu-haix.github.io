#!/usr/bin/env python3

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import re
import shutil
import subprocess
import tempfile
import urllib.error
import urllib.parse
import urllib.request
import time
from datetime import datetime
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
STATIC_DATA_DIR = ROOT / "static" / "data"
SOURCES_PATH = STATIC_DATA_DIR / "sources.json"
GENERATED_DATA_DIR = ROOT / "data" / "generated"
CONTENT_PEOPLE_DIR = ROOT / "content" / "people"
OG_DIR = ROOT / "static" / "og"

PEOPLE_PLACEHOLDER = "/images/people/people-placeholder.webp"
PUBLICATION_PLACEHOLDER = "/images/publications/paper-placeholder.webp"
WEBP_SOURCE_EXT_RE = re.compile(r"\.(?:jpe?g|png)(?=$|[?#])", re.IGNORECASE)


CSV_KEYS = {
    "people": "peopleCsvUrl",
    "publications": "publicationsCsvUrl",
    "news": "newsCsvUrl",
    "research": "researchCsvUrl",
}

CONTEST_AWARD_PUBLICATION_KEYS = {
    "omniobserve",
    "longtermrms",
    "urop2026-omniobserve",
    "urop2026-longtermrms",
}
CONTEST_AWARD_NOTE = "Honorable Mention · NYCU CS Undergraduate Project Contest, Spring 2026"
OMNIOBSERVE_PUBLICATION_KEYS = {"omniobserve", "urop2026-omniobserve"}
OMNIOBSERVE_VIDEO_URL = "https://youtu.be/l1eS5ZlEzFM"


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Sync spreadsheet CSV and generate SEO pages/data"
    )
    parser.add_argument(
        "--fetch",
        action="store_true",
        help="Fetch CSV from remote URLs in static/data/sources.json",
    )
    parser.add_argument(
        "--generate-og",
        action="store_true",
        help="Generate per-people Open Graph images from Gravatar",
    )
    args = parser.parse_args()

    sources = load_sources()
    if args.fetch:
        fetch_remote_csvs(sources)

    people_rows = read_csv_rows(STATIC_DATA_DIR / "people.csv")
    publications_rows = read_csv_rows(STATIC_DATA_DIR / "publications.csv")
    news_rows = read_csv_rows(STATIC_DATA_DIR / "news.csv")
    research_rows = read_csv_rows(STATIC_DATA_DIR / "research.csv")

    people = normalize_people(people_rows)
    publications = normalize_publications(publications_rows, people)
    news = normalize_news(news_rows)
    research = normalize_research(research_rows)

    GENERATED_DATA_DIR.mkdir(parents=True, exist_ok=True)
    write_json(GENERATED_DATA_DIR / "people.json", people)
    write_json(GENERATED_DATA_DIR / "publications.json", publications)
    write_json(GENERATED_DATA_DIR / "news.json", news)
    write_json(GENERATED_DATA_DIR / "research.json", research)

    generate_people_content(people)

    if args.generate_og:
        generate_people_og_images(people)

    print(
        f"Generated {len(people)} people, {len(publications)} publications, {len(news)} news, {len(research)} research rows"
    )


def load_sources() -> dict:
    if not SOURCES_PATH.exists():
        return {}
    return json.loads(SOURCES_PATH.read_text(encoding="utf-8"))


def fetch_remote_csvs(sources: dict) -> None:
    for stem, key in CSV_KEYS.items():
        url = str(sources.get(key, "")).strip()
        if not url:
            continue

        target = STATIC_DATA_DIR / f"{stem}.csv"
        try:
            body = fetch_text(url)
            if not body.strip():
                raise ValueError("empty csv")
            body = normalize_newlines(body)
            target.write_text(body, encoding="utf-8")
            print(f"Fetched {stem}.csv")
        except Exception as error:  # noqa: BLE001
            print(f"Skip remote {stem}.csv: {error}")


def fetch_text(url: str) -> str:
    req = urllib.request.Request(
        add_cache_buster(url),
        headers={
            "User-Agent": "nycu-haix-sync/1.0",
            "Cache-Control": "no-cache",
            "Pragma": "no-cache",
        },
    )
    with urllib.request.urlopen(req, timeout=30) as response:  # noqa: S310
        return response.read().decode("utf-8")


def fetch_bytes(url: str) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": "nycu-haix-sync/1.0"})
    with urllib.request.urlopen(req, timeout=30) as response:  # noqa: S310
        return response.read()


def add_cache_buster(url: str) -> str:
    parsed = urllib.parse.urlparse(url)
    if parsed.netloc != "docs.google.com" or "/spreadsheets/" not in parsed.path:
        return url

    query = urllib.parse.parse_qsl(parsed.query, keep_blank_values=True)
    query.append(("_haix_cache_bust", str(int(time.time()))))
    return urllib.parse.urlunparse(
        parsed._replace(query=urllib.parse.urlencode(query))
    )


def read_csv_rows(path: Path) -> list[dict]:
    if not path.exists():
        return []

    with path.open("r", encoding="utf-8", newline="") as fp:
        reader = csv.DictReader(fp)
        rows = []
        for row in reader:
            normalized = {}
            for key, value in row.items():
                nk = normalize_header(key)
                normalized[nk] = (value or "").strip()
            rows.append(normalized)
        return rows


def normalize_header(value: str | None) -> str:
    text = str(value or "").strip().lower()
    return re.sub(r"\s+", "_", text)


def normalize_newlines(text: str) -> str:
    return str(text or "").replace("\r\n", "\n").replace("\r", "\n")


def pick(row: dict, *keys: str) -> str:
    for key in keys:
        value = row.get(key, "")
        if str(value).strip():
            return normalize_apostrophes(str(value).strip())
    return ""


def normalize_people(rows: list[dict]) -> list[dict]:
    people = []
    for index, row in enumerate(rows):
        name = pick(row, "name", "student", "student_name")
        if not name:
            continue

        email = pick(row, "email", "mail", "e_mail", "e-mail")
        username = build_people_username(
            pick(row, "username", "user", "slug"),
            name,
            email,
            index,
        )
        description = pick(row, "description", "bio", "intro")
        profile_markdown = pick(
            row, "profile_markdown", "profile_md", "markdown", "profile", "about"
        )
        role = pick(row, "role", "position")
        degree = pick(row, "degree", "program", "group")
        year = pick(row, "year", "grade", "ms_year")
        tags = parse_tags(pick(row, "tags", "tag", "labels", "interests"))
        explicit_photo = pick(row, "photo", "photo_url", "image")

        local_photo = local_people_photo(username)
        if explicit_photo:
            photo = normalize_image_path(explicit_photo)
            if is_external_url(photo) and local_photo:
                photo = local_photo
            og_image = photo
        elif local_photo:
            photo = local_photo
            og_image = local_photo
        else:
            photo = PEOPLE_PLACEHOLDER
            og_image = PEOPLE_PLACEHOLDER

        og_image_local = f"/og/{username}.webp"

        seo_description = build_people_seo_description(
            name=name,
            description=description,
            profile_markdown=profile_markdown,
            role=role,
            degree=degree,
            year=year,
            tags=tags,
        )

        people.append(
            {
                "name": name,
                "username": username,
                "role": role,
                "degree": degree,
                "year": year,
                "email": email,
                "github": clean_url(pick(row, "github", "github_page", "github_url")),
                "orcid": normalize_orcid_url(pick(row, "orcid", "orcid_url")),
                "scholar": clean_url(
                    pick(
                        row,
                        "scholar",
                        "scholar_url",
                        "google_scholar",
                        "google_scholar_url",
                    )
                ),
                "website": clean_url(
                    pick(
                        row,
                        "website",
                        "personal_website",
                        "homepage",
                        "site",
                        "personal_site",
                    )
                ),
                "photo": photo,
                "description": description,
                "profile_markdown": profile_markdown,
                "tags": tags,
                "seo_description": seo_description,
                "og_image": og_image,
                "og_image_local": og_image_local,
            }
        )

    ensure_unique_usernames(people)
    people.sort(key=people_sort_key)
    return people


def normalize_publications(
    rows: list[dict], people: list[dict] | None = None
) -> list[dict]:
    publications = []
    people_by_username, people_by_name = build_people_lookup(people or [])
    for row in rows:
        title = pick(row, "title")
        if not title:
            continue
        authors = pick(row, "authors")
        author_usernames = pick(
            row,
            "author_usernames",
            "author_slugs",
            "author_profiles",
            "people_usernames",
        )
        year_text = pick(row, "year", "publication_year")
        year_num = parse_leading_int(year_text)
        doi = normalize_doi_url(pick(row, "doi", "doi_url"))
        pdf = clean_url(pick(row, "pdf", "pdf_url"))
        proceedings = pick(row, "proceedings", "venue", "journal")
        key = normalize_publication_key(
            pick(row, "key", "slug", "id", "publication_key", "project_key"),
            title,
            pdf,
        )
        video = clean_url(
            pick(row, "video", "video_url", "youtube", "youtube_url", "demo", "demo_url")
        ) or infer_publication_video(key)
        explicit_thumbnail = pick(row, "thumbnail", "thumbnail_url", "image")
        thumbnail = (
            normalize_image_path(explicit_thumbnail)
            if explicit_thumbnail
            else infer_publication_thumbnail(pdf)
        )
        award = pick(row, "award", "note") or infer_publication_award(key)
        category = normalize_publication_category(pick(row, "category", "type", "pub_type"))
        publications.append(
            {
                "key": key,
                "title": title,
                "authors": authors,
                "author_usernames": author_usernames,
                "author_list": build_publication_author_list(
                    authors,
                    author_usernames,
                    people_by_username,
                    people_by_name,
                ),
                "proceedings": proceedings,
                "year": year_text,
                "year_num": year_num,
                "doi": doi,
                "thumbnail": thumbnail,
                "pdf": pdf,
                "website": clean_url(pick(row, "website", "url", "link")),
                "video": video,
                "award": award,
                "category": category,
                "highlight": is_highlighted_publication(key, award),
            }
        )
    publications.sort(key=lambda item: item.get("year_num", 0), reverse=True)
    return publications


def build_people_lookup(people: list[dict]) -> tuple[dict[str, dict], dict[str, dict]]:
    by_username = {}
    by_name = {}
    for person in people:
        username = slugify_username(person.get("username", ""))
        if username and username not in by_username:
            by_username[username] = person

        name_key = normalize_name_key(person.get("name", ""))
        if name_key and name_key not in by_name:
            by_name[name_key] = person
    return by_username, by_name


def build_publication_author_list(
    authors: str,
    author_usernames: str,
    people_by_username: dict[str, dict],
    people_by_name: dict[str, dict],
) -> list[dict]:
    names = split_author_names(authors)
    usernames = parse_author_usernames(author_usernames)
    author_list = []

    for index, name in enumerate(names):
        username = usernames[index] if index < len(usernames) else ""
        person = None
        if username:
            person = people_by_username.get(slugify_username(username))
        if person is None:
            person = people_by_name.get(normalize_name_key(name))

        item = {"name": name}
        if person:
            item.update(
                {
                    "username": person.get("username", ""),
                    "photo": person.get("photo", ""),
                    "url": f"/people/{person.get('username', '')}/",
                }
            )
        author_list.append(item)

    return author_list


def split_author_names(authors: str) -> list[str]:
    return [
        token.strip()
        for token in str(authors or "").split(",")
        if token.strip()
    ]


def parse_author_usernames(value: str) -> list[str]:
    # Blanks keep their place, so an outside author never shifts the next link.
    return [
        slugify_username(token) for token in re.split(r"[;,|/、，]", str(value or ""))
    ]


def normalize_name_key(value: str) -> str:
    return re.sub(r"\s+", " ", str(value or "").strip()).casefold()


def infer_publication_thumbnail(pdf: str) -> str:
    value = str(pdf or "").strip()
    if not value:
        return PUBLICATION_PLACEHOLDER

    path = value.split("?", 1)[0].split("#", 1)[0]
    stem = Path(path).stem
    if not stem:
        return PUBLICATION_PLACEHOLDER

    candidate = f"/images/publications/{stem}.webp"
    if (ROOT / "static" / candidate.lstrip("/")).exists():
        return candidate

    return PUBLICATION_PLACEHOLDER


def infer_publication_video(key: str) -> str:
    if slugify_key(key) in OMNIOBSERVE_PUBLICATION_KEYS:
        return OMNIOBSERVE_VIDEO_URL
    return ""


def normalize_publication_key(explicit_key: str, title: str, pdf: str) -> str:
    if explicit_key:
        return slugify_key(explicit_key)

    pdf_stem = Path(str(pdf or "").split("?", 1)[0].split("#", 1)[0]).stem
    if pdf_stem:
        return slugify_key(pdf_stem)

    return slugify_key(title)


def slugify_key(value: str) -> str:
    text = str(value or "").strip().lower()
    text = re.sub(r"[^a-z0-9]+", "-", text)
    return text.strip("-")


def infer_publication_award(key: str) -> str:
    if publication_key_matches(key):
        return CONTEST_AWARD_NOTE
    return ""


def is_highlighted_publication(key: str, award: str) -> bool:
    award_key = str(award or "").strip().lower()
    return publication_key_matches(key) or "honorable mention" in award_key


def publication_key_matches(key: str) -> bool:
    return str(key or "").strip().lower() in CONTEST_AWARD_PUBLICATION_KEYS


def normalize_publication_category(value: str) -> str:
    normalized = str(value or "").strip().lower()
    if normalized in ("late-breaking", "late breaking", "lbw", "latebreaking", "poster", "demo", "workshop"):
        return "late-breaking"
    return ""


def normalize_news(rows: list[dict]) -> list[dict]:
    news_items = []
    for row in rows:
        title = pick(row, "title", "headline")
        content = pick(row, "content", "body", "description", "text")
        if not title and not content:
            continue
        date_raw = pick(row, "date", "time", "datetime", "published_at", "published")
        news_items.append(
            {
                "date": normalize_news_date(date_raw),
                "title": title,
                "content": content,
                "link_url": clean_url(pick(row, "link_url", "link", "url", "website")),
                "link_text": pick(row, "link_text", "link_label"),
            }
        )
    news_items.sort(key=lambda item: item.get("date", ""), reverse=True)
    return news_items


def normalize_news_date(value: str) -> str:
    """`2026/9/7` or `September 7, 2026` become `2026-09-07`; anything else is kept."""
    words = re.sub(r"\bSept\b", "Sep", re.sub(r"[.,]", " ", value))
    words = " ".join(words.split())
    for pattern in ("%B %d %Y", "%b %d %Y", "%d %B %Y", "%d %b %Y"):
        try:
            return datetime.strptime(words, pattern).strftime("%Y-%m-%d")
        except ValueError:
            continue
    match = re.fullmatch(r"(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})", value.strip())
    if not match:
        return value
    year, month, day = match.groups()
    return f"{year}-{int(month):02d}-{int(day):02d}"


def normalize_research(rows: list[dict]) -> list[dict]:
    research_items = []
    for row in rows:
        topic = pick(row, "topic", "title", "area", "name")
        description = pick(row, "description", "details", "content", "summary")
        if not topic and not description:
            continue
        research_items.append(
            {
                "topic": topic,
                "description": description,
                "order_num": parse_int(
                    pick(row, "order", "sort", "rank", "index"), default=9999
                ),
            }
        )
    research_items.sort(
        key=lambda item: (item.get("order_num", 9999), item.get("topic", ""))
    )
    return research_items


def parse_leading_int(value: str) -> int:
    match = re.match(r"\s*(\d+)", str(value or ""))
    return int(match.group(1)) if match else 0


def parse_int(value: str, default: int = 0) -> int:
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


def build_people_username(
    explicit_username: str, name: str, email: str, index: int
) -> str:
    explicit = slugify_username(explicit_username)
    if explicit:
        return explicit

    from_name = slugify_username(name)
    if from_name:
        return from_name

    from_email = slugify_username(email.split("@")[0] if email else "")
    if from_email:
        return from_email

    return f"people-{index + 1}"


def slugify_username(value: str) -> str:
    text = str(value or "").strip().lower()
    text = re.sub(r"[^a-z0-9]+", "-", text)
    text = re.sub(r"^-+|-+$", "", text)
    return text[:64]


def ensure_unique_usernames(people: list[dict]) -> None:
    seen = set()
    for person in people:
        base = slugify_username(person.get("username", "")) or "people"
        candidate = base
        serial = 2
        while candidate in seen:
            candidate = f"{base}-{serial}"
            serial += 1
        person["username"] = candidate
        seen.add(candidate)


def people_sort_key(person: dict) -> tuple:
    return (
        role_weight(person.get("role", "")),
        parse_int(person.get("year", ""), default=9999),
        person.get("name", ""),
    )


def role_weight(role: str) -> int:
    text = str(role or "").lower()
    if any(token in text for token in ("pi", "faculty", "prof")):
        return 0
    if any(token in text for token in ("master", "ms")):
        return 1
    if any(token in text for token in ("undergrad", "bachelor")):
        return 2
    if "phd" in text:
        return 3
    return 9


def parse_tags(value: str) -> list[str]:
    tokens = re.split(r"[;,|/、，]+", str(value or ""))
    tags = []
    seen = set()
    for token in tokens:
        label = token.strip()
        if not label:
            continue
        key = label.lower()
        if key in seen:
            continue
        seen.add(key)
        tags.append(label)
    return tags


def clean_url(value: str) -> str:
    return str(value or "").strip()


def is_external_url(value: str) -> bool:
    text = str(value or "").strip().lower()
    return text.startswith(("http://", "https://", "//"))


def static_asset_exists(url_path: str) -> bool:
    path = str(url_path or "").split("?", 1)[0].split("#", 1)[0].lstrip("/")
    return bool(path) and (ROOT / "static" / path).exists()


def normalize_image_path(value: str) -> str:
    text = clean_url(value)
    if not text:
        return ""
    if text == "/images/people/people-placeholder.svg":
        return PEOPLE_PLACEHOLDER
    if text == "/images/publications/paper-placeholder.svg":
        return PUBLICATION_PLACEHOLDER
    if is_external_url(text):
        return text

    candidate = WEBP_SOURCE_EXT_RE.sub(".webp", text, count=1)
    if candidate != text and static_asset_exists(candidate):
        return candidate
    return text


def local_people_photo(username: str) -> str:
    slug = slugify_username(username)
    if not slug:
        return ""
    candidate = f"/images/people/{slug}.webp"
    if static_asset_exists(candidate):
        return candidate
    return ""


def normalize_doi_url(doi: str) -> str:
    value = str(doi or "").strip()
    if not value:
        return ""
    if value.startswith("http://") or value.startswith("https://"):
        return value
    return f"https://doi.org/{value}"


def normalize_orcid_url(value: str) -> str:
    text = str(value or "").strip()
    if not text:
        return ""
    if text.startswith("http://") or text.startswith("https://"):
        return text
    return f"https://orcid.org/{text}"


def gravatar_url(email: str, size: int) -> str:
    token = str(email or "").strip().lower()
    if not token:
        token = "people@nycu-haix.invalid"
    digest = hashlib.md5(token.encode("utf-8"), usedforsecurity=False).hexdigest()
    return f"https://www.gravatar.com/avatar/{digest}?s={size}&d=404&r=g"

def compose_people_meta(role: str, degree: str, year: str) -> str:
    parts = [part for part in (role, degree, f"Year {year}" if year else "") if part]
    return ", ".join(parts)


def build_people_seo_description(
    *,
    name: str,
    description: str,
    profile_markdown: str,
    role: str,
    degree: str,
    year: str,
    tags: list[str],
) -> str:
    parts = [str(name or "").strip()]

    meta = compose_people_meta(role, degree, year)
    if meta:
        parts.append(meta)

    cleaned_tags = [
        str(tag or "").strip() for tag in (tags or []) if str(tag or "").strip()
    ]
    if cleaned_tags:
        parts.append(f"Tags: {', '.join(cleaned_tags)}")

    cleaned_description = normalize_spaces(description)
    if cleaned_description:
        parts.append(cleaned_description)

    profile_text = full_profile_text(profile_markdown)
    if profile_text and profile_text != cleaned_description:
        parts.append(profile_text)

    normalized_parts = []
    for part in parts:
        normalized = normalize_spaces(part)
        if normalized:
            normalized_parts.append(normalized)
    if normalized_parts:
        return " | ".join(normalized_parts)

    return f"{name} profile at Human-AI & Creative Computing (HAIX) Lab, NYCU."


def full_profile_text(markdown: str) -> str:
    value = str(markdown or "").replace("\r\n", "\n").replace("\r", "\n")
    lines = [line.strip() for line in value.split("\n") if line.strip()]
    if not lines:
        return ""
    text = " ".join(lines)
    return strip_markdown_inline(text)


def strip_markdown_inline(text: str) -> str:
    value = str(text or "")
    value = re.sub(r"!\[[^\]]*\]\(([^)]+)\)", "", value)
    value = re.sub(r"\[([^\]]+)\]\(([^)]+)\)", r"\1", value)
    value = re.sub(r"`([^`]+)`", r"\1", value)
    value = value.replace("**", "").replace("__", "")
    value = value.replace("*", "").replace("_", "")
    value = re.sub(r"\s+", " ", value)
    return value.strip()


def normalize_spaces(text: str) -> str:
    return re.sub(r"\s+", " ", str(text or "")).strip()


def normalize_apostrophes(text: str) -> str:
    value = str(text or "")
    return (
        value.replace("\u2018", "'")
        .replace("\u2019", "'")
        .replace("\u02bc", "'")
        .replace("\uff07", "'")
    )


def write_json(path: Path, data: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )


def yaml_quote(value: str) -> str:
    text = str(value or "")
    text = text.replace("\\", "\\\\").replace('"', '\\"')
    return f'"{text}"'


def generate_people_content(people: list[dict]) -> None:
    CONTENT_PEOPLE_DIR.mkdir(parents=True, exist_ok=True)

    index_path = CONTENT_PEOPLE_DIR / "_index.md"
    index_path.write_text(
        "---\n"
        'title: "People"\n'
        'description: "People of Human-AI & Creative Computing (HAIX) Lab at NYCU."\n'
        'url: "/people/"\n'
        "---\n\n"
        "This page is generated from the latest spreadsheet people data.\n",
        encoding="utf-8",
    )

    for old_file in CONTENT_PEOPLE_DIR.glob("*.md"):
        if old_file.name == "_index.md":
            continue
        old_file.unlink()

    for person in people:
        body = str(
            person.get("profile_markdown") or person.get("description") or ""
        ).strip()
        if not body:
            body = "Profile details will be updated soon."

        lines = [
            "---",
            f"title: {yaml_quote(person.get('name', ''))}",
            f"slug: {yaml_quote(person.get('username', ''))}",
            f"description: {yaml_quote(person.get('seo_description', ''))}",
            f"profile_summary: {yaml_quote(person.get('description', ''))}",
            f"username: {yaml_quote(person.get('username', ''))}",
            f"role: {yaml_quote(person.get('role', ''))}",
            f"degree: {yaml_quote(person.get('degree', ''))}",
            f"year: {yaml_quote(person.get('year', ''))}",
            f"email: {yaml_quote(person.get('email', ''))}",
            f"github: {yaml_quote(person.get('github', ''))}",
            f"orcid: {yaml_quote(person.get('orcid', ''))}",
            f"scholar: {yaml_quote(person.get('scholar', ''))}",
            f"website: {yaml_quote(person.get('website', ''))}",
            f"photo: {yaml_quote(person.get('photo', ''))}",
            f"og_image: {yaml_quote(person.get('og_image', ''))}",
            f"og_image_local: {yaml_quote(person.get('og_image_local', ''))}",
            "aliases:",
            f"  - {yaml_quote('/' + person.get('username', '') + '/')}",
            f"  - {yaml_quote('/labmem/' + person.get('username', '') + '/')}",
            "tags:",
        ]

        tags = person.get("tags", [])
        if tags:
            for tag in tags:
                lines.append(f"  - {yaml_quote(tag)}")
        else:
            lines.append('  - ""')

        lines.extend(["---", "", body.strip(), ""])

        target = CONTENT_PEOPLE_DIR / f"{person['username']}.md"
        target.write_text("\n".join(lines), encoding="utf-8")


def generate_people_og_images(people: list[dict]) -> None:
    OG_DIR.mkdir(parents=True, exist_ok=True)

    image_converter = find_image_converter()
    if not image_converter:
        print("Skip OG image generation: ImageMagick `magick` or `convert` is required")
        return

    for old_file in OG_DIR.glob("*.webp"):
        old_file.unlink()

    for person in people:
        username = person.get("username", "")
        if not username:
            continue
        url = gravatar_url(person.get("email", ""), 1200)
        target = OG_DIR / f"{username}.webp"
        try:
            body = fetch_bytes(url)
            write_webp_image(body, target, image_converter)
        except (urllib.error.URLError, RuntimeError, subprocess.CalledProcessError) as error:
            print(f"Skip OG image for {username}: {error}")


def find_image_converter() -> str:
    return shutil.which("magick") or shutil.which("convert") or ""


def write_webp_image(body: bytes, target: Path, image_converter: str) -> None:
    with tempfile.NamedTemporaryFile(suffix=".image") as fp:
        fp.write(body)
        fp.flush()
        subprocess.run(
            [
                image_converter,
                fp.name,
                "-auto-orient",
                "-resize",
                "1600x1600>",
                "-strip",
                "-quality",
                "82",
                str(target),
            ],
            check=True,
        )


if __name__ == "__main__":
    main()
