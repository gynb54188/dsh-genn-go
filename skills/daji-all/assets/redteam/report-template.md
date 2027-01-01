# {{PROJECT}} 渗透测试报告

- 范围：{{SCOPE}}
- 时间：{{START}} ~ {{END}}
- 目标：{{TARGETS}}
- 结论：{{ONE_LINE_SUMMARY}}

## 1. 资产与入口

| 主机 | 端口/服务 | 版本 | 入口 | 备注 |
|---|---|---|---|---|
|  |  |  |  |  |

## 2. 漏洞清单

### V-01 {{TITLE}}
- 等级：{{CRITICAL/HIGH/MEDIUM/LOW}} / CVSS: {{VECTOR}} = {{SCORE}}
- 位置：{{URL / HOST / FILE}}
- 类型：{{TYPE}}
- 复现：
```sh
{{COMMAND}}
```
- 证据：{{STATUS + RESPONSE_SNIPPET}}
- 影响：{{IMPACT}}
- 修复：{{FIX}}

## 3. 攻击链

```
外网 → {{ENTRY}} → {{PIVOT}} → {{PRIV}} → {{DC}}
```

## 4. 已控主机与权限

| 主机 | 账号 | 权限 | 入口 | 时间 |
|---|---|---|---|---|
|  |  |  |  |  |

## 5. 复测

| 编号 | 结果 | 复测时间 | 备注 |
|---|---|---|---|
|  |  |  |  |

## 6. 附录

- 命令日志：{{LOG_PATH}}
- 时间线：{{TIMELINE}}
