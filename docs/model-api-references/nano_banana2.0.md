# Nano Banana 2 API Documentation

> **2026-12-26 re-check** (same page, saved as
> `UGC copy/archive/kie-additions-2026-12-26/evidence/market__google__nanobanana2.md`, lines 129-139):
> `image_input` is `maxItems: 14` again ("supports up to 14 images", 30 MB each). The catalog caps
> references at 14 since release `kie-additions-20261226`. `google_search` is still not a field, and the
> prices are unchanged.

> **2026-10-20 re-check** (`https://docs.kie.ai/market/google/nanobanana2.md`, lines 124-133 of the
> saved spec): `image_input` is now `maxItems: 10` ("supports up to 10 images", 30 MB each), where
> this capture said 14; and `google_search` is gone from the input schema, which lists `prompt`,
> `image_input`, `aspect_ratio`, `resolution` and `output_format` only. The catalog caps references
> at 10 and sends no `google_search`, so the "Google Search" toggle is gone; a `googleSearch`
> setting an installed app or a saved draft still sends is ignored, never refused. Price
> unchanged, quoted from `kie.ai/nano-banana-2`: "now just 8 credits ($0.04) for 1 K, 12 credits
> ($0.06) for 2 K, and 18 credits ($0.09) for 4 K". The fields below are updated to match.

> Generate content using the Nano Banana 2 model

## Overview

This document describes how to use the Nano Banana 2 model for content generation. The process consists of two steps:
1. Create a generation task
2. Query task status and results

## Authentication

All API requests require a Bearer Token in the request header:

```
Authorization: Bearer YOUR_API_KEY
```

Get API Key:
1. Visit [API Key Management Page](https://kie.ai/api-key) to get your API Key
2. Add to request header: `Authorization: Bearer YOUR_API_KEY`

---

## 1. Create Generation Task

### API Information
- **URL**: `POST https://api.kie.ai/api/v1/jobs/createTask`
- **Content-Type**: `application/json`

### Request Parameters

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| model | string | Yes | Model name, format: `nano-banana-2` |
| input | object | Yes | Input parameters object |
| callBackUrl | string | No | Callback URL for task completion notifications. If provided, the system will send POST requests to this URL when the task completes (success or fail). If not provided, no callback notifications will be sent. Example: `"https://your-domain.com/api/callback"` |

### Model Parameter

The `model` parameter specifies which AI model to use for content generation.

| Property | Value | Description |
|----------|-------|-------------|
| **Format** | `nano-banana-2` | The exact model identifier for this API |
| **Type** | string | Must be passed as a string value |
| **Required** | Yes | This parameter is mandatory for all requests |

> **Note**: The model parameter must match exactly as shown above. Different models have different capabilities and parameter requirements.

### Callback URL Parameter

The `callBackUrl` parameter allows you to receive automatic notifications when your task completes.

| Property | Value | Description |
|----------|-------|-------------|
| **Purpose** | Task completion notification | Receive real-time updates when your task finishes |
| **Method** | POST request | The system sends POST requests to your callback URL |
| **Timing** | When task completes | Notifications sent for both success and failure states |
| **Content** | Query Task API response | Callback content structure is identical to the Query Task API response |
| **Parameters** | Complete request data | The `param` field contains the complete Create Task request parameters, not just the input section |
| **Optional** | Yes | If not provided, no callback notifications will be sent |

**Important Notes:**
- The callback content structure is identical to the Query Task API response
- The `param` field contains the complete Create Task request parameters, not just the input section  
- If `callBackUrl` is not provided, no callback notifications will be sent

### input Object Parameters

#### prompt
- **Type**: `string`
- **Required**: Yes
- **Description**: A text description of the image you want to generate
- **Max Length**: 20000 characters
- **Default Value**: `"translation of all the text to Hindi."`

#### image_input
- **Type**: `array`
- **Required**: No
- **Description**: Please provide the URL of the uploaded file,Input images to transform or use as reference (supports up to 14 images; 10 from 2026-10-20 to 2026-12-26)
- **Max Items**: 10
- **Max File Size**: 30MB
- **Accepted File Types**: image/jpeg, image/png, image/webp
- **Multiple Files**: Yes
- **Default Value**: `["https://static.aiquickdraw.com/tools/example/1772164675129_TZfXY2Sn.png"]`

#### aspect_ratio
- **Type**: `string`
- **Required**: No
- **Description**: Aspect ratio of the generated image
- **Options**:
  - `1:1`: 1:1
  - `1:4`: 1:4
  - `1:8`: 1:8
  - `2:3`: 2:3
  - `3:2`: 3:2
  - `3:4`: 3:4
  - `4:1`: 4:1
  - `4:3`: 4:3
  - `4:5`: 4:5
  - `5:4`: 5:4
  - `8:1`: 8:1
  - `9:16`: 9:16
  - `16:9`: 16:9
  - `21:9`: 21:9
  - `auto`: Auto
- **Default Value**: `"auto"`

#### google_search (removed)
No longer in the input schema as of the 2026-10-20 re-check. It was a boolean, default `false`:
"Use Google Web Search grounding to generate images based on real-time information".

#### resolution
- **Type**: `string`
- **Required**: No
- **Description**: Resolution of the generated image. Higher resolutions take longer to generate.
- **Options**:
  - `1K`: 1K
  - `2K`: 2K
  - `4K`: 4K
- **Default Value**: `"1K"`

#### output_format
- **Type**: `string`
- **Required**: No
- **Description**: Format of the output image
- **Options**:
  - `jpg`: JPG
  - `png`: PNG
- **Default Value**: `"jpg"`

### Request Example

```json
{
  "model": "nano-banana-2",
  "input": {
    "prompt": "translation of all the text to Hindi.",
    "image_input": ["https://static.aiquickdraw.com/tools/example/1772164675129_TZfXY2Sn.png"],
    "aspect_ratio": "auto",
    "resolution": "1K",
    "output_format": "jpg"
  }
}
```
### Response Example

```json
{
  "code": 200,
  "msg": "success",
  "data": {
    "taskId": "281e5b0*********************f39b9"
  }
}
```

### Response Parameters

| Parameter | Type | Description |
|-----------|------|-------------|
| code | integer | Response status code, 200 indicates success |
| msg | string | Response message |
| data.taskId | string | Task ID for querying task status |

---

## 2. Query Task Status

### API Information
- **URL**: `GET https://api.kie.ai/api/v1/jobs/recordInfo`
- **Parameter**: `taskId` (passed via URL parameter)

### Request Example
```
GET https://api.kie.ai/api/v1/jobs/recordInfo?taskId=281e5b0*********************f39b9
```

### Response Example

```json
{
  "code": 200,
  "msg": "success",
  "data": {
    "taskId": "281e5b0*********************f39b9",
    "model": "nano-banana-2",
    "state": "waiting",
    "param": "{\"model\":\"nano-banana-2\",\"input\":{\"prompt\":\"translation of all the text to Hindi.\",\"image_input\":[\"https://static.aiquickdraw.com/tools/example/1772164675129_TZfXY2Sn.png\"],\"aspect_ratio\":\"auto\",\"resolution\":\"1K\",\"output_format\":\"jpg\"}}",
    "resultJson": "{\"resultUrls\":[\"https://static.aiquickdraw.com/tools/example/1772164735327_ts0byl1Q.png\"]}",
    "failCode": null,
    "failMsg": null,
    "costTime": null,
    "completeTime": null,
    "createTime": 1757584164490
  }
}
```

### Response Parameters

| Parameter | Type | Description |
|-----------|------|-------------|
| code | integer | Response status code, 200 indicates success |
| msg | string | Response message |
| data.taskId | string | Task ID |
| data.model | string | Model name used |
| data.state | string | Task status: `waiting`(waiting),  `success`(success), `fail`(fail) |
| data.param | string | Task parameters (JSON string) |
| data.resultJson | string | Task result (JSON string, available when task is success). Structure depends on outputMediaType: `{resultUrls: []}` for image/media/video, `{resultObject: {}}` for text |
| data.failCode | string | Failure code (available when task fails) |
| data.failMsg | string | Failure message (available when task fails) |
| data.costTime | integer | Task duration in milliseconds (available when task is success) |
| data.completeTime | integer | Completion timestamp (available when task is success) |
| data.createTime | integer | Creation timestamp |

---

## Usage Flow

1. **Create Task**: Call `POST https://api.kie.ai/api/v1/jobs/createTask` to create a generation task
2. **Get Task ID**: Extract `taskId` from the response
3. **Wait for Results**: 
   - If you provided a `callBackUrl`, wait for the callback notification
   - If no `callBackUrl`, poll status by calling `GET https://api.kie.ai/api/v1/jobs/recordInfo`
4. **Get Results**: When `state` is `success`, extract generation results from `resultJson`

## Error Codes

| Status Code | Description |
|-------------|-------------|
| 200 | Request successful |
| 400 | Invalid request parameters |
| 401 | Authentication failed, please check API Key |
| 402 | Insufficient account balance |
| 404 | Resource not found |
| 422 | Parameter validation failed |
| 429 | Request rate limit exceeded |
| 500 | Internal server error |

