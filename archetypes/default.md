---
title: {{ .File.ContentBaseName | replaceRE "-" " " | title | jsonify }}
date: {{ .Date }}
draft: true
---
