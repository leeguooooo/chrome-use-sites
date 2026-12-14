# 贝壳二手房

[English](README.md)

`chrome-use site ke/ershoufang --city dl --district ganjingzi --min-price 20 --max-price 30 --rooms 2 --limit 20`

城市和区域使用网址中的代码，总价单位为万元。只读取第一页，按房源逐条核验后限制数量。返回标题、链接、小区、户型、面积、朝向、总价和单价。跳过无法核验的记录，区域重定向或全部不可验证时返回错误。自动切换城市需要 chrome-use 1.5.314。
