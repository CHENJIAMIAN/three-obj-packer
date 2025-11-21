import * as THREE from 'three';
import { MTLLoader } from 'three/examples/jsm/loaders/MTLLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { unzipSync, strFromU8 } from 'three/examples/jsm/libs/fflate.module.js';

export class ZipLoader {
    constructor() {
        this.manager = new THREE.LoadingManager();
    }

    async load(blob) {
        const arrayBuffer = await blob.arrayBuffer();
        const zip = unzipSync(new Uint8Array(arrayBuffer));
        const files = {};

        // Create blobs for all files in the zip
        for (const path in zip) {
            files[path] = zip[path];
        }

        // Helper to get blob URL for a file in the zip
        const getBlobURL = (path) => {
            const fileData = files[path];
            if (!fileData) return null;
            const blob = new Blob([fileData], { type: 'application/octet-stream' });
            return URL.createObjectURL(blob);
        };

        // Setup loading manager to redirect URLs to blob URLs
        const manager = new THREE.LoadingManager();
        manager.setURLModifier((url) => {
            // Remove any leading ./ or /
            const cleanUrl = url.replace(/^(\.?\/)/, '');

            // If the file exists in the zip, return its blob URL
            if (files[cleanUrl]) {
                console.log('Loading from zip:', cleanUrl);
                return getBlobURL(cleanUrl);
            }

            return url;
        });

        // Load OBJ + MTL
        if (files['model.obj'] && files['materials.mtl']) {
            return new Promise((resolve, reject) => {
                const mtlLoader = new MTLLoader(manager);
                const mtlContent = strFromU8(files['materials.mtl']);

                const materials = mtlLoader.parse(mtlContent);
                materials.preload();

                const objLoader = new OBJLoader(manager);
                objLoader.setMaterials(materials);

                const objContent = strFromU8(files['model.obj']);
                const object = objLoader.parse(objContent);

                object.name = 'ExportedModel';

                resolve(object);
            });
        } else {
            throw new Error('ZIP does not contain model.obj and materials.mtl');
        }
    }
}
