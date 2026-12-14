# Ke resale listings

[中文](README.zh.md)

`chrome-use site ke/ershoufang --city dl --district ganjingzi --min-price 20 --max-price 30 --rooms 2 --limit 20`

Reads one page. Use city and district slugs. Prices are in 10,000 CNY. Returns title, listing URL, community, layout, area, direction, total and unit price. Unverified cards are skipped. A redirect or lack of evidence fails the request. Requires chrome-use 1.5.314 for automatic city selection.
